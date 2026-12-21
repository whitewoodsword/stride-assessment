import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { createSite } from "./site";
import { pruneExpired } from "./session";

const production = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT ?? 3000);
const publicOrigin = process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL;
const origin = new URL(publicOrigin || "http://127.0.0.1:" + port);
if (production && (!publicOrigin || origin.protocol !== "https:"))
  throw new Error("Set APP_ORIGIN to the public HTTPS origin.");
async function connect() {
  if (process.argv.includes("--local")) {
    if (production)
      throw new Error("Local demo mode requires a development environment.");
    const { developmentPostgres } = await import("../scripts/postgres");
    return developmentPostgres();
  }
  if (!process.env.DATABASE_URL)
    throw new Error("Set DATABASE_URL or use npm run dev for a local demo.");
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  return { db, stop: () => db.$disconnect() };
}
const runtime = await connect();
const { db } = runtime;
await db.$connect();
const app = createSite(db, origin.origin);
const server = app.listen(port, production ? "0.0.0.0" : "127.0.0.1", () =>
  console.log("Stride API ready at " + origin.origin),
);
const cleanup = setInterval(() => {
  pruneExpired(db, new Date()).catch(() =>
    console.error("Session cleanup failed"),
  );
}, 3600000);
cleanup.unref();
export async function stop() {
  clearInterval(cleanup);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await runtime.stop();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
