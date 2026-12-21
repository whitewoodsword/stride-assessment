import type { Assessment, Prisma } from "@prisma/client";
import {
  progress,
  report,
  receipt,
  type StepBody,
  type Progress,
} from "./contracts";
import { checkBody, targetIssue, estimate, curve, dateOnly } from "./estimate";
import { conflict, invalid, notReady, HttpError } from "./errors";

type Tx = Prisma.TransactionClient;
type Answers = Omit<Assessment, "userId" | "updatedAt">;
const blank = {
  goal: null,
  sex: null,
  age: null,
  heightCm: null,
  weightKg: null,
  targetKg: null,
  activity: null,
};

function snapshot(a: Answers): Progress {
  const fields = {
    version: a.version,
    step: a.step,
    goal: a.goal,
    sex: a.sex,
    age: a.age,
    heightCm: a.heightCm?.toNumber(),
    weightKg: a.weightKg?.toNumber(),
    targetKg: a.targetKg?.toNumber(),
    activity: a.activity,
  };
  return progress.parse(
    Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null)),
  );
}

export async function readProgress(tx: Tx, userId: string) {
  return snapshot(await tx.assessment.findUniqueOrThrow({ where: { userId } }));
}

// Acquire this lock before reading version or taking the subscription lock.
async function lockAssessment(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT "userId" FROM "Assessment" WHERE "userId"=${userId}::uuid FOR UPDATE`;
  return readProgress(tx, userId);
}

export async function save(
  tx: Tx,
  userId: string,
  change: StepBody | { version: number },
  now: Date,
) {
  const current = await lockAssessment(tx, userId);
  if (change.version > current.version) conflict();
  let next: Progress;
  if ("step" in change) {
    const { step, version, ...answers } = change;
    // Only a completely identical retry can bypass the stale-version guard.
    if (
      step <= current.step &&
      Object.entries(answers).every(([k, v]) => Reflect.get(current, k) === v)
    )
      return current;
    if (version !== current.version) conflict();
    if (step > current.step + 1)
      throw new HttpError(
        409,
        "STEP_OUT_OF_ORDER",
        "Complete the earlier steps first.",
        "step",
      );
    next = progress.parse({
      ...current,
      ...answers,
      version: version + 1,
      step: Math.max(step, current.step),
    });
    if ("weightKg" in next) checkBody(next);
    if ("targetKg" in next) {
      const issue = targetIssue(next);
      if (issue) {
        if (step === 4) invalid("targetKg", issue);
        // An earlier answer invalidated the target. Retain the first three steps.
        const { version, goal, sex, age, heightCm, weightKg } = next;
        next = { version, step: 3, goal, sex, age, heightCm, weightKg };
      }
    }
  } else {
    if (change.version !== current.version) conflict();
    next = { version: current.version + 1, step: 0 };
  }
  const result = next.step === 5 ? estimate(next, now) : null;
  if (current.step === 5)
    await tx.assessmentResult.delete({ where: { userId } });
  const updated = await tx.assessment.updateMany({
    where: { userId, version: current.version },
    data: { ...blank, ...next },
  });
  if (updated.count !== 1) conflict();
  if (result)
    await tx.assessmentResult.create({
      data: { userId, sourceVersion: next.version, ...result },
    });
  return next;
}

export async function readResult(tx: Tx, userId: string) {
  const a = await readProgress(tx, userId);
  if (a.step !== 5) notReady();
  const subscription = await tx.subscription.findUnique({
    where: { userId },
    select: { status: true, payment: { select: { receiptId: true } } },
  });
  const where = { userId, sourceVersion: a.version, sourceStep: 5 };
  const summary = {
    version: a.version,
    goal: a.goal,
    weightKg: a.weightKg,
    targetKg: a.targetKg,
  };
  if (subscription?.status !== "PAID" || !subscription.payment) {
    const row = await tx.assessmentResult.findUnique({
      where,
      select: { bmi: true },
    });
    if (!row) notReady();
    return report.parse({
      ...summary,
      bmi: row.bmi.toNumber(),
      subscriptionStatus: "FREE",
      unlockRequired: true,
    });
  }
  const row = await tx.assessmentResult.findUnique({ where });
  if (!row) notReady();
  return report.parse({
    ...summary,
    subscriptionStatus: "PAID",
    unlockRequired: false,
    bmi: row.bmi.toNumber(),
    dailyKcal: row.dailyKcal,
    targetDate: dateOnly(row.targetDate),
    algorithmVersion: row.algorithmVersion,
    curve: curve(a.weightKg, a.targetKg, row),
  });
}

export async function pay(tx: Tx, userId: string, expectedVersion?: number) {
  const state = await lockAssessment(tx, userId);
  if (expectedVersion !== undefined && expectedVersion !== state.version)
    conflict();
  if (
    state.step !== 5 ||
    !(await tx.assessmentResult.findUnique({
      where: { userId, sourceVersion: state.version },
      select: { userId: true },
    }))
  )
    notReady();
  await tx.$queryRaw`SELECT "userId" FROM "Subscription" WHERE "userId"=${userId}::uuid FOR UPDATE`;
  const { receiptId, paidAt } = await tx.payment.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });
  await tx.subscription.updateMany({
    where: { userId, status: "FREE" },
    data: { status: "PAID" },
  });
  return receipt.parse({
    subscriptionStatus: "PAID",
    receiptId,
    paidAt: paidAt.toISOString(),
  });
}
