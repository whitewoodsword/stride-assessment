import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const host = "127.0.0.1";
async function availablePort() {
  const socket = createServer();
  await new Promise<void>((resolve, reject) =>
    socket.once("error", reject).listen(0, host, resolve),
  );
  const address = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  if (!address || typeof address === "string")
    throw Error("Expected a TCP listener");
  return address.port;
}

// initdb on Windows embeds native installation paths in SQL using the local
// code page. A temporary junction avoids a non-UTF8 path without moving the repo.
async function initWindows(
  databaseDir: string,
  password: string,
  flags: string[],
) {
  const packageName = "@embedded-postgres/windows-x64";
  const { initdb } = await import(packageName);
  const temp = await mkdtemp(join(tmpdir(), "stride-init-"));
  const alias = join(temp, "native");
  const file = join(temp, "pw");
  try {
    await symlink(dirname(dirname(initdb)), alias, "junction");
    try {
      await writeFile(file, password, { flag: "wx", mode: 0o600 });
      try {
        execFileSync(
          join(alias, "bin", "initdb.exe"),
          [
            "-D",
            databaseDir,
            "--username=stride",
            "--auth=scram-sha-256",
            "--pwfile=" + file,
            ...flags,
          ],
          { windowsHide: true },
        );
      } finally {
        await unlink(file);
      }
    } finally {
      await unlink(alias);
    }
  } finally {
    await rmdir(temp);
  }
}

export async function temporaryPostgres() {
  return startPostgres(
    await mkdtemp(join(tmpdir(), "stride-pg-")),
    randomBytes(24).toString("hex"),
    false,
  );
}

// Only the local cluster is auto-migrated. Never reuse an external DATABASE_URL.
export async function developmentPostgres() {
  const root = resolve(".local", "stride-pg17");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const databaseDir = join(root, "data");
  const passwordFile = join(root, "password");
  if (
    !existsSync(passwordFile) &&
    !existsSync(join(databaseDir, "PG_VERSION"))
  ) {
    await writeFile(passwordFile, randomBytes(24).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  }
  const password = await readFile(passwordFile, "utf8");
  return startPostgres(databaseDir, password, true);
}

// On elevated Windows runners, pg_ctl launches the server with a restricted
// token. Running postgres.exe directly can exit before it emits a ready line.
async function startWindowsTestCluster(dir: string, port: number) {
  const packageName = "@embedded-postgres/windows-x64";
  const { initdb } = await import(packageName);
  const control = join(dirname(initdb), "pg_ctl.exe");
  const log = join(dir, "test-server.log");
  const run = (...args: string[]) =>
    execFileSync(control, ["-D", dir, "-w", "-t", "30", ...args], {
      windowsHide: true,
      // The postmaster inherits open pipes on Windows, blocking execFileSync.
      stdio: "ignore",
    });
  try {
    run("start", "-l", log, "-o", "-p " + port + " -h " + host);
  } catch (error) {
    const last = await readFile(log, "utf8").catch(() => "");
    throw new Error(
      "pg_ctl could not start the test cluster. " + last.slice(-1000),
      { cause: error },
    );
  }
  return async () => {
    run("stop", "-m", "fast");
    const target = resolve(dir);
    if (
      dirname(target) === resolve(tmpdir()) &&
      /^stride-pg-[a-zA-Z0-9]{6}$/.test(basename(target))
    ) {
      await rm(target, { recursive: true, maxRetries: 3 });
    }
  };
}

async function startPostgres(
  databaseDir: string,
  password: string,
  persistent: boolean,
) {
  const port = await availablePort();
  const initdbFlags = ["--locale=C", "--encoding=UTF8"];
  const pg = new EmbeddedPostgres({
    databaseDir,
    user: "stride",
    password,
    port,
    authMethod: "scram-sha-256",
    initdbFlags,
    postgresFlags: ["-h", host],
    persistent,
    onLog: () => {},
  });
  if (!existsSync(join(databaseDir, "PG_VERSION"))) {
    if (process.platform === "win32" && /[^\x00-\x7f]/.test(process.cwd())) {
      await initWindows(databaseDir, password, initdbFlags);
    } else {
      await pg.initialise();
    }
  }
  let stopCluster: () => Promise<void>;
  if (process.platform === "win32" && !persistent) {
    stopCluster = await startWindowsTestCluster(databaseDir, port);
  } else {
    await pg.start();
    stopCluster = () => pg.stop();
  }
  const url =
    "postgresql://stride:" + password + "@" + host + ":" + port + "/postgres";
  const prisma = (...args: string[]) =>
    execFileSync(
      process.execPath,
      ["node_modules/prisma/build/index.js", ...args],
      {
        env: { ...process.env, DATABASE_URL: url },
        windowsHide: true,
        encoding: "utf8",
        stdio: "pipe",
      },
    );
  try {
    prisma("migrate", "deploy");
    const db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url }),
    });
    return {
      db,
      prisma,
      async stop() {
        try {
          await db.$disconnect();
        } finally {
          await stopCluster();
        }
      },
    };
  } catch (error) {
    await stopCluster();
    throw error;
  }
}
