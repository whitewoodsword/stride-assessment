import { randomUUID, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { temporaryPostgres } from "../scripts/postgres";

let pg: Awaited<ReturnType<typeof temporaryPostgres>>;
beforeAll(async () => {
  pg = await temporaryPostgres();
}, 60000);
afterAll(async () => {
  await pg?.stop();
}, 20000);
const newUser = async () =>
  (await pg.db.user.create({ data: { subscription: { create: {} } } })).id;
const complete = {
  version: 5,
  step: 5,
  goal: "loss",
  sex: "Female",
  age: 34,
  heightCm: 165,
  weightKg: 68,
  targetKg: 62,
  activity: 2,
} as const;
const result = {
  sourceVersion: 5,
  bmi: 24.98,
  dailyKcal: 2000,
  targetDate: new Date("2027-03-15"),
  algorithmVersion: "fixture",
};

describe("PostgreSQL schema", () => {
  it("deploys again without drift", () => {
    pg.prisma("migrate", "deploy");
    pg.prisma(
      "migrate",
      "diff",
      "--from-config-datasource",
      "--to-schema",
      "prisma/schema.prisma",
      "--exit-code",
    );
  }, 30000);

  it("allows a fresh draft and a unique expiring session", async () => {
    const userId = await newUser();
    const draft = await pg.db.assessment.create({ data: { userId } });
    expect(draft).toMatchObject({ step: 0, version: 0, goal: null });
    const tokenHash = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 600000);
    await pg.db.session.create({ data: { userId, tokenHash, expiresAt } });
    await expect(
      pg.db.session.create({
        data: { userId: await newUser(), tokenHash, expiresAt },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      pg.db.session.create({ data: { userId, tokenHash: "raw", expiresAt } }),
    ).rejects.toThrow(/session_digest/);
    await expect(
      pg.db.session.create({
        data: { userId, tokenHash: "a".repeat(64), expiresAt: new Date(0) },
      }),
    ).rejects.toThrow(/session_lifetime/);
  });

  it.each([
    [{ step: 6, version: 6, activity: null }, "assessment_progress"],
    [{ version: 4 }, "assessment_progress"],
    [{ age: null }, "assessment_prefix"],
    [{ step: 3 }, "assessment_prefix"],
    [{ age: 19 }, "assessment_bounds"],
    [{ heightCm: 225.01 }, "assessment_bounds"],
    [{ weightKg: 29.9 }, "assessment_bounds"],
    [{ targetKg: 29.9 }, "assessment_bounds"],
    [{ activity: 4 }, "assessment_bounds"],
    [{ targetKg: 68 }, "assessment_direction"],
    [{ goal: "keep" as const }, "assessment_direction"],
    [{ goal: "gain" as const }, "assessment_direction"],
  ] as const)("rejects invalid state %j", async (patch, reason) => {
    const userId = await newUser();
    await expect(
      pg.db.assessment.create({ data: { userId, ...complete, ...patch } }),
    ).rejects.toThrow(reason);
  });

  it("accepts only one writer with the same version", async () => {
    const userId = await newUser();
    await pg.db.assessment.create({ data: { userId } });
    const writes = await Promise.all(
      (["loss", "gain"] as const).map((goal) =>
        pg.db.assessment.updateMany({
          where: { userId, version: 0 },
          data: { step: 1, version: { increment: 1 }, goal },
        }),
      ),
    );
    expect(writes.map((w) => w.count).sort()).toEqual([0, 1]);
  });

  it("binds reports to a completed version and rolls failed edits back", async () => {
    const userId = await newUser();
    const data = { userId, ...result };
    await pg.db.assessment.create({ data: { userId, ...complete } });
    await expect(
      pg.db.assessmentResult.create({ data: { ...data, sourceStep: 4 } }),
    ).rejects.toThrow("result_complete");
    await expect(
      pg.db.assessmentResult.create({ data: { ...data, sourceVersion: 4 } }),
    ).rejects.toMatchObject({ code: "P2003" });
    await pg.db.assessmentResult.create({ data });
    await expect(
      pg.db.assessment.update({ where: { userId }, data: { version: 6 } }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      pg.db.$transaction([
        pg.db.assessmentResult.delete({ where: { userId } }),
        pg.db.assessment.update({
          where: { userId },
          data: { version: 6, targetKg: 71 },
        }),
      ]),
    ).rejects.toThrow("assessment_direction");
    expect(await pg.db.assessmentResult.count({ where: { userId } })).toBe(1);
  });

  it("drops the previous report when changing the goal invalidates the target", async () => {
    const userId = await newUser();
    await pg.db.assessment.create({ data: { userId, ...complete } });
    await pg.db.assessmentResult.create({ data: { userId, ...result } });
    await pg.db.$transaction([
      pg.db.assessmentResult.delete({ where: { userId } }),
      pg.db.assessment.update({
        where: { userId, version: 5 },
        data: {
          version: 6,
          goal: "gain",
          step: 3,
          targetKg: null,
          activity: null,
        },
      }),
    ]);
    const updated = await pg.db.assessment.findUniqueOrThrow({
      where: { userId },
      include: { result: true },
    });
    expect(updated).toMatchObject({
      version: 6,
      step: 3,
      goal: "gain",
      age: 34,
      targetKg: null,
      activity: null,
      result: null,
    });
    expect(updated.weightKg?.toNumber()).toBe(68);
  });

  it("rolls back the subscription and receipt together if checkout fails", async () => {
    const userId = await newUser();
    await expect(
      pg.db.$transaction(async (tx) => {
        await tx.payment.create({ data: { userId } });
        await tx.subscription.update({
          where: { userId },
          data: { status: "PAID" },
        });
        throw new Error("checkout interrupted");
      }),
    ).rejects.toThrow("checkout interrupted");
    const state = await pg.db.subscription.findUniqueOrThrow({
      where: { userId },
      include: { payment: true },
    });
    expect(state).toMatchObject({ status: "FREE", payment: null });
  });

  it("permits one simulated receipt per subscription, including concurrent retries", async () => {
    const userId = await newUser();
    const other = await newUser();
    const writes = await Promise.all(
      [0, 1].map(() =>
        pg.db.payment.createMany({
          data: [{ userId, receiptId: randomUUID() }],
          skipDuplicates: true,
        }),
      ),
    );
    expect(writes.map((w) => w.count).sort()).toEqual([0, 1]);
    expect(await pg.db.payment.count({ where: { userId: other } })).toBe(0);
    await pg.db.user.delete({ where: { id: userId } });
    expect(await pg.db.payment.count({ where: { userId } })).toBe(0);
  });
});
