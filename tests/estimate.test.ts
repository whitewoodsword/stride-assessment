import { describe, it, expect } from "vitest";
import { curve, dateOnly, estimate } from "../server/estimate";
const sample = {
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
const date = new Date("2026-12-21T23:59:59.999Z");

describe("stride-demo-v1", () => {
  it("matches the review example and uses the UTC calculation date", () => {
    const r = estimate(sample, date);
    expect(r).toMatchObject({
      bmi: 24.98,
      algorithmVersion: "stride-demo-v1",
      dailyKcal: 1889,
      computedAt: date,
    });
    expect(dateOnly(r.targetDate)).toBe("2027-06-07");
    const series = curve(68, 62, r);
    expect(series[0]).toEqual({ date: "2026-12-21", weightKg: 68 });
    expect(series.at(-1)).toEqual({ date: "2027-06-07", weightKg: 62 });
    for (let i = 1; i < series.length; i++) {
      expect(series[i].date > series[i - 1].date).toBe(true);
      expect(series[i].weightKg).toBeLessThanOrEqual(series[i - 1].weightKg);
    }
  });
  it("uses a flat 12-week review period for maintenance", () => {
    const r = estimate({ ...sample, goal: "keep", targetKg: 68 }, date);
    expect(dateOnly(r.targetDate)).toBe("2027-03-15");
    expect(curve(68, 68, r).every((p) => p.weightKg === 68)).toBe(true);
  });
  it("handles small gains across leap day without duplicate dates", () => {
    const r = estimate(
      { ...sample, goal: "gain", targetKg: 68.1, sex: "Male" },
      new Date("2028-02-26T13:00Z"),
    );
    expect(curve(68, 68.1, r)).toEqual([
      { date: "2028-02-26", weightKg: 68 },
      { date: "2028-02-29", weightKg: 68.1 },
    ]);
    expect(r.dailyKcal).toBe(2647);
  });
  it("accounts for all frequency buckets and never uses rounded BMI for screening", () => {
    const estimates = [0, 1, 2, 3].map(
      (activity) => estimate({ ...sample, activity }, date).dailyKcal,
    );
    expect(estimates).toEqual([1406, 1648, 1889, 2131]);
    expect(() =>
      estimate(
        { ...sample, heightCm: 200, weightKg: 74, targetKg: 74, goal: "keep" },
        date,
      ),
    ).not.toThrow();
    expect(() =>
      estimate(
        {
          ...sample,
          heightCm: 200.01,
          weightKg: 74,
          targetKg: 74,
          goal: "keep",
        },
        date,
      ),
    ).toThrow(/starting BMI/);
  });
  it.each([
    { age: undefined },
    { age: -1 },
    { age: 19 },
    { age: 76 },
    { age: 22.4 },
    { sex: undefined },
    { weightKg: 0 },
    { weightKg: 250 },
    { weightKg: undefined },
    { heightCm: 0 },
    { heightCm: 121 },
    { heightCm: undefined },
    { heightCm: Infinity },
    { targetKg: 0 },
    { targetKg: 68 },
    { targetKg: 75 },
    { targetKg: 50 },
    { goal: "gain", targetKg: 82 },
    { goal: "keep" },
    { activity: 4 },
    { heightCm: 200, weightKg: 100, targetKg: 74.9 },
    { heightCm: 150, weightKg: 43, age: 75, activity: 0, targetKg: 42 },
    {
      heightCm: 220,
      weightKg: 190,
      age: 20,
      sex: "Male",
      activity: 3,
      targetKg: 165,
    },
  ])("rejects unsupported profile %j", (patch) => {
    expect(() =>
      estimate({ ...sample, ...patch } as Parameters<typeof estimate>[0], date),
    ).toThrow();
  });
});
