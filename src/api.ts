import type { z } from "zod";
import {
  progress,
  report,
  receipt,
  errorBody,
  type StepBody,
} from "../server/contracts";

export class ApiFailure extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly field?: string,
  ) {
    super(message);
  }
}
async function call<T>(
  path: string,
  schema: z.ZodType<T>,
  data?: object,
  method = data ? "POST" : "GET",
): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    ...(data
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {}),
  });
  const json = await response.json();
  if (!response.ok) {
    const error = errorBody.parse(json);
    throw new ApiFailure(error.message, error.code, error.field);
  }
  return schema.parse(json);
}
export const api = {
  start: () => call("/api/session", progress, {}),
  resume: () => call("/api/assessment", progress),
  save: (step: StepBody) => call("/api/assessment", progress, step, "PATCH"),
  reset: (version: number) =>
    call("/api/assessment/reset", progress, { version }),
  result: () => call("/api/result", report),
  pay: (version: number) => call("/pay", receipt, { version }),
};
