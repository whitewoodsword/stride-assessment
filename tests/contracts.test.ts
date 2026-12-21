import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { api } from "../docs/openapi";
import {
  stepBody,
  report,
  progress,
  receipt,
  resetBody,
  emptyBody,
  payBody,
  errorBody,
} from "../server/contracts";

const validators = {
  Step: stepBody,
  Progress: progress,
  Report: report,
  Receipt: receipt,
  Reset: resetBody,
  Empty: emptyBody,
  Pay: payBody,
  Error: errorBody,
};
const submitted = { step: 3, version: 2, heightCm: 165, weightKg: 68 };
const summary = {
  version: 5,
  goal: "loss",
  bmi: 24.98,
  weightKg: 68,
  targetKg: 62,
  subscriptionStatus: "FREE",
  unlockRequired: true,
};
const finished = {
  ...submitted,
  goal: "loss",
  step: 5,
  version: 5,
  sex: "Female",
  age: 34,
  targetKg: 62,
  activity: 2,
};

describe("example payloads and API boundaries", () => {
  it("keeps the exported specification in sync and validates all request/response examples", () => {
    const file = JSON.parse(
      readFileSync(new URL("../docs/openapi.json", import.meta.url), "utf8"),
    );
    expect(file).toEqual(api);
    let count = 0;
    for (const path of Object.values(api.paths)) {
      for (const operation of Object.values(path)) {
        const bodies: unknown[] = [...Object.values(operation.responses)];
        if ("requestBody" in operation) bodies.push(operation.requestBody);
        for (const item of bodies) {
          const { schema, examples } = (
            item as {
              content: {
                "application/json": {
                  schema: { $ref: string };
                  examples?: Record<string, { value: unknown }>;
                };
              };
            }
          ).content["application/json"];
          const key = schema.$ref.split("/").at(-1) as keyof typeof validators;
          expect(validators[key]).toBeDefined();
          for (const { value } of Object.values(examples ?? {})) {
            expect(validators[key].parse(value)).toEqual(value);
            count++;
          }
        }
      }
    }
    expect(count).toBeGreaterThanOrEqual(18);
  });

  it.each([
    { weightKg: 0 },
    { weightKg: 69.95 },
    { weightKg: "68" },
    { weightKg: null },
    { heightCm: Infinity },
    { heightCm: 165.123 },
    { version: -1 },
    { version: 1.2 },
    { step: 4 },
    { age: 34 },
    { userId: "someone-else" },
    { subscriptionStatus: "PAID" },
  ])("rejects overposting or bad measurements %j", (patch) => {
    expect(stepBody.safeParse({ ...submitted, ...patch }).success).toBe(false);
  });

  it("accepts valid boundary decimals, rejects missing fields and fractional ages", () => {
    expect(
      stepBody.safeParse({ ...submitted, heightCm: 165.27, weightKg: 68.1 })
        .success,
    ).toBe(true);
    for (const age of [undefined, 34.5, 19, 76]) {
      expect(
        stepBody.safeParse({ version: 1, step: 2, sex: "Male", age }).success,
      ).toBe(false);
    }
    expect(progress.safeParse({ ...finished, age: undefined }).success).toBe(
      false,
    );
    expect(progress.safeParse({ ...finished, step: 4 }).success).toBe(false);
  });

  it.each([
    "dailyKcal",
    "targetDate",
    "algorithmVersion",
    "curve",
    "result",
    "tokenHash",
    "userId",
  ])("forbids %s on both free report and progress", (key) => {
    expect(report.safeParse({ ...summary, [key]: null }).success).toBe(false);
    expect(progress.safeParse({ ...finished, [key]: null }).success).toBe(
      false,
    );
  });

  it("requires the complete paid shape and prevents user-controlled unlocks", () => {
    expect(
      report.safeParse({
        ...summary,
        subscriptionStatus: "PAID",
        unlockRequired: false,
      }).success,
    ).toBe(false);
    expect(
      report.safeParse({ ...summary, unlockRequired: false }).success,
    ).toBe(false);
    expect(emptyBody.safeParse({ userId: 42 }).success).toBe(false);
    expect(resetBody.safeParse({ version: 1, status: "PAID" }).success).toBe(
      false,
    );
  });
});
