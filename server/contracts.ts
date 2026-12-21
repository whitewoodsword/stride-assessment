import { z } from "zod";

// Wire format uses numbers in metric units even when the UI displays lb / ft.
const version = z.int().min(0).max(2147483647);
const mass = z.number().min(30).max(250).multipleOf(0.1);
const goal = { goal: z.enum(["loss", "keep", "gain"]) };
const profile = {
  sex: z.enum(["Female", "Male"]),
  age: z.int().min(20).max(75),
};
const measurements = {
  heightCm: z.number().min(120).max(225).multipleOf(0.01),
  weightKg: mass,
};
const target = { targetKg: mass };
const exercise = {
  activity: z
    .int()
    .min(0)
    .max(3)
    .describe("每周运动次数分组。0=无，1=1–2 次，2=3–4 次，3=至少 5 次"),
};
const physical = { ...goal, ...profile, ...measurements };
const planned = { ...physical, ...target };

export const emptyBody = z.strictObject({});
// The UI confirms the report it displayed. A manual {} replay uses the latest.
export const payBody = z.strictObject({ version: version.optional() });
export const resetBody = z.strictObject({ version });
export const stepBody = z.discriminatedUnion("step", [
  z.strictObject({ step: z.literal(1), version, ...goal }),
  z.strictObject({ step: z.literal(2), version, ...profile }),
  z.strictObject({ step: z.literal(3), version, ...measurements }),
  z.strictObject({ step: z.literal(4), version, ...target }),
  z.strictObject({ step: z.literal(5), version, ...exercise }),
]);

// Only a contiguous prefix can be restored. No result fields on this route.
export const progress = z.discriminatedUnion("step", [
  z.strictObject({ step: z.literal(0), version }),
  z.strictObject({ step: z.literal(1), version: version.min(1), ...goal }),
  z.strictObject({
    step: z.literal(2),
    version: version.min(2),
    ...goal,
    ...profile,
  }),
  z.strictObject({ step: z.literal(3), version: version.min(3), ...physical }),
  z.strictObject({ step: z.literal(4), version: version.min(4), ...planned }),
  z.strictObject({
    step: z.literal(5),
    version: version.min(5),
    ...planned,
    ...exercise,
  }),
]);

const summary = {
  version: version.min(5),
  bmi: z.number().positive().max(999.99).multipleOf(0.01),
  ...goal,
  weightKg: mass,
  ...target,
};
export const report = z.discriminatedUnion("subscriptionStatus", [
  z.strictObject({
    ...summary,
    subscriptionStatus: z.literal("FREE"),
    unlockRequired: z.literal(true),
  }),
  z.strictObject({
    ...summary,
    subscriptionStatus: z.literal("PAID"),
    unlockRequired: z.literal(false),
    dailyKcal: z.int().positive(),
    targetDate: z.iso.date(),
    algorithmVersion: z.string().trim().min(1).max(40),
    curve: z
      .array(z.strictObject({ date: z.iso.date(), weightKg: mass }))
      .min(2),
  }),
]);

export const receipt = z.strictObject({
  subscriptionStatus: z.literal("PAID"),
  receiptId: z.uuid(),
  paidAt: z.iso.datetime(),
});
export const errorBody = z.strictObject({
  code: z.enum([
    "INVALID_JSON",
    "SESSION_REQUIRED",
    "ORIGIN_REJECTED",
    "VERSION_CONFLICT",
    "STEP_OUT_OF_ORDER",
    "REPORT_NOT_READY",
    "PAYLOAD_TOO_LARGE",
    "JSON_REQUIRED",
    "INVALID_INPUT",
    "INTERNAL_ERROR",
  ]),
  message: z.string().min(1),
  field: z.string().optional(),
});
export type StepBody = z.infer<typeof stepBody>;
export type Progress = z.infer<typeof progress>;
export type Report = z.infer<typeof report>;
export type Receipt = z.infer<typeof receipt>;
