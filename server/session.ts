import { createHash, randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { readProgress } from "./assessment";
import { HttpError } from "./errors";

type Tx = Prisma.TransactionClient;
export const lifetimeMs = 7 * 86400000;
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

async function lookup(tx: Tx, cookie: string | undefined, now: Date) {
  const ids = cookie
    ?.split(";")
    .map((token) => token.trim())
    .filter((token) => token.startsWith("sessionId="));
  if (ids?.length !== 1) return null;
  const token = ids[0].slice("sessionId=".length);
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return tx.session.findUnique({
    where: { tokenHash: digest(token), expiresAt: { gt: now } },
    select: { userId: true },
  });
}

export async function ensureSession(
  db: PrismaClient,
  cookie: string | undefined,
  now: Date,
) {
  return db.$transaction(
    async (tx) => {
      const existing = await lookup(tx, cookie, now);
      if (existing)
        return {
          token: null,
          progress: await readProgress(tx, existing.userId),
        };
      const token = randomBytes(32).toString("hex");
      const user = await tx.user.create({
        data: {
          sessions: {
            create: {
              tokenHash: digest(token),
              createdAt: now,
              expiresAt: new Date(now.getTime() + lifetimeMs),
            },
          },
          assessment: { create: {} },
          subscription: { create: {} },
        },
        select: { id: true },
      });
      return { token, progress: await readProgress(tx, user.id) };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export function authenticated<T>(
  db: PrismaClient,
  cookie: string | undefined,
  now: Date,
  write: boolean,
  action: (tx: Tx, userId: string) => Promise<T>,
) {
  return db.$transaction(
    async (tx) => {
      const session = await lookup(tx, cookie, now);
      if (!session)
        throw new HttpError(
          401,
          "SESSION_REQUIRED",
          "Start a new session to continue.",
        );
      return action(tx, session.userId);
    },
    { isolationLevel: write ? "ReadCommitted" : "RepeatableRead" },
  );
}

// Only anonymous demo accounts with expired sessions are eligible for deletion.
export async function pruneExpired(db: PrismaClient, now: Date) {
  return db.$transaction(async (tx) => {
    const expired = { expiresAt: { lte: now } };
    const users = await tx.user.deleteMany({
      where: { sessions: { some: expired, every: expired } },
    });
    const sessions = await tx.session.deleteMany({ where: expired });
    return { users: users.count, additionalSessions: sessions.count };
  });
}
