import type { z } from "zod";
import type { errorBody } from "./contracts";

type Code = z.infer<typeof errorBody>["code"];
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: Code,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}
export function invalid(field: string, message: string): never {
  throw new HttpError(422, "INVALID_INPUT", message, field);
}
export function conflict(): never {
  throw new HttpError(
    409,
    "VERSION_CONFLICT",
    "Your answers have changed. Reload the latest assessment.",
  );
}
export function notReady(): never {
  throw new HttpError(
    409,
    "REPORT_NOT_READY",
    "Complete the assessment first.",
  );
}
