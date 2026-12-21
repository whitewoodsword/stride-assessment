import { progress, type Progress } from "./contracts";
import { invalid } from "./errors";

type Complete = Extract<Progress, { step: 5 }>;
type Body = Pick<Complete, "heightCm" | "weightKg">;
type Plan = Body & Pick<Complete, "goal" | "targetKg">;
const day = 86400000;
const algorithmVersion = "stride-demo-v1";
export const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

// Use the unrounded ratio for screening. Bounds are a demo scope, not a diagnosis.
export function checkBody({ weightKg, heightCm }: Body) {
  const bmi = weightKg / (heightCm / 100) ** 2;
  if (bmi < 18.5 || bmi > 40)
    invalid(
      "weightKg",
      "Check the height and weight. This demo models starting BMI from 18.5 to 40.",
    );
  return bmi;
}
export function targetIssue({
  goal,
  heightCm,
  weightKg,
  targetKg,
}: Plan): string | undefined {
  if (goal === "keep")
    return targetKg === weightKg
      ? undefined
      : "Use your current weight for maintenance.";
  if (goal === "loss" && targetKg >= weightKg)
    return "Choose a lower target for weight loss.";
  if (goal === "gain" && targetKg <= weightKg)
    return "Choose a higher target for weight gain.";
  if (
    Math.abs(Math.round(targetKg * 10) - Math.round(weightKg * 10)) * 4 >
    Math.round(weightKg * 10)
  )
    return "The demo supports changes up to 25% of starting weight.";
  const targetBmi = targetKg / (heightCm / 100) ** 2;
  if (targetBmi < 18.5 || (goal === "gain" && targetBmi >= 30))
    return "This target is outside the range of the demo model.";
}

// Mifflin–St Jeor for resting energy. Activity, offset and rate are illustrative.
export function estimate(input: Complete, computedAt: Date) {
  const a = progress.parse(input);
  if (a.step !== 5) invalid("step", "Missing answers.");
  const bmi = checkBody(a);
  const issue = targetIssue(a);
  if (issue) invalid("targetKg", issue);
  const resting =
    10 * a.weightKg +
    6.25 * a.heightCm -
    5 * a.age +
    (a.sex === "Male" ? 5 : -161);
  const factor = [1.2, 1.375, 1.55, 1.725][a.activity];
  const offset = { loss: -250, keep: 0, gain: 250 }[a.goal];
  const dailyKcal = Math.round(Math.max(resting, resting * factor + offset));
  if (dailyKcal < 1200 || dailyKcal > 5000)
    invalid(
      "activity",
      "These inputs fall outside the demo energy range. Review your answers.",
    );
  const tenths = Math.abs(
    Math.round(a.targetKg * 10) - Math.round(a.weightKg * 10),
  );
  const days = a.goal === "keep" ? 84 : Math.ceil((tenths * 28) / 10);
  const targetDate = new Date(Date.parse(dateOnly(computedAt)) + days * day);
  return {
    bmi: Number(bmi.toFixed(2)),
    dailyKcal,
    targetDate,
    computedAt,
    algorithmVersion,
  };
}

export function curve(
  start: number,
  end: number,
  result: { computedAt: Date; targetDate: Date; algorithmVersion: string },
) {
  if (result.algorithmVersion !== algorithmVersion)
    throw new Error("Unsupported model version");
  const from = Date.parse(dateOnly(result.computedAt));
  const days = Math.round((result.targetDate.getTime() - from) / day);
  if (days < 1) throw new Error("Invalid stored horizon");
  const intervals = Math.min(12, Math.ceil(days / 7));
  return Array.from({ length: intervals + 1 }, (_, i) => {
    const elapsed = Math.round((i * days) / intervals);
    return {
      date: dateOnly(new Date(from + elapsed * day)),
      weightKg: Number((start + ((end - start) * elapsed) / days).toFixed(1)),
    };
  });
}
