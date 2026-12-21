import express, { type ErrorRequestHandler } from "express";
import type { PrismaClient } from "@prisma/client";
import type { z } from "zod";
import {
  emptyBody,
  stepBody,
  resetBody,
  payBody,
  errorBody,
} from "./contracts";
import { authenticated, ensureSession, lifetimeMs } from "./session";
import { pay, readProgress, readResult, save } from "./assessment";
import { HttpError } from "./errors";

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const first = parsed.error.issues[0];
  const field = first.path[0];
  throw new HttpError(
    422,
    "INVALID_INPUT",
    "Check the fields for this step.",
    typeof field === "string" ? field : undefined,
  );
}

const handleError: ErrorRequestHandler = (err, _req, res, _next) => {
  let problem: HttpError;
  if (err instanceof HttpError) problem = err;
  else if (err.status === 413)
    problem = new HttpError(413, "PAYLOAD_TOO_LARGE", "Request exceeds 8 KiB.");
  else if (err.status === 415)
    problem = new HttpError(
      415,
      "JSON_REQUIRED",
      "Send uncompressed UTF-8 JSON.",
    );
  else if (err.status === 400)
    problem = new HttpError(400, "INVALID_JSON", "Malformed JSON request.");
  else {
    console.error("Internal request failure", err.name, err.code);
    problem = new HttpError(
      500,
      "INTERNAL_ERROR",
      "Unable to process the request. Please try again.",
    );
  }
  res.status(problem.status).json(
    errorBody.parse({
      code: problem.code,
      message: problem.message,
      field: problem.field,
    }),
  );
};

export function createApp(
  db: PrismaClient,
  origin: string,
  clock: () => Date = () => new Date(),
) {
  const app = express();
  const secure = new URL(origin).protocol === "https:";
  app.disable("x-powered-by");
  app.disable("etag");
  app.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (req.method === "POST" || req.method === "PATCH") {
      const source = req.get("Origin");
      if (
        (source !== undefined && source !== origin) ||
        req.get("Sec-Fetch-Site") === "cross-site"
      )
        throw new HttpError(
          403,
          "ORIGIN_REJECTED",
          "Use the same origin as the assessment.",
        );
      if (!req.is("application/json"))
        throw new HttpError(415, "JSON_REQUIRED", "Send a JSON request.");
    }
    if (Object.keys(req.query).length)
      throw new HttpError(
        422,
        "INVALID_INPUT",
        "Query parameters are not supported.",
      );
    next();
  });
  app.use(express.json({ limit: "8kb", strict: false, inflate: false }));
  app.post("/api/session", async (req, res) => {
    parse(emptyBody, req.body);
    const { token, progress } = await ensureSession(
      db,
      req.headers.cookie,
      clock(),
    );
    if (token)
      res.cookie("sessionId", token, {
        secure,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: lifetimeMs,
      });
    res.status(token ? 201 : 200).json(progress);
  });
  app.get("/api/assessment", async (req, res) => {
    res.json(
      await authenticated(db, req.headers.cookie, clock(), false, readProgress),
    );
  });
  app.patch("/api/assessment", async (req, res) => {
    const change = parse(stepBody, req.body),
      now = clock();
    res.json(
      await authenticated(db, req.headers.cookie, now, true, (tx, id) =>
        save(tx, id, change, now),
      ),
    );
  });
  app.post("/api/assessment/reset", async (req, res) => {
    const change = parse(resetBody, req.body),
      now = clock();
    res.json(
      await authenticated(db, req.headers.cookie, now, true, (tx, id) =>
        save(tx, id, change, now),
      ),
    );
  });
  app.get("/api/result", async (req, res) => {
    res.json(
      await authenticated(db, req.headers.cookie, clock(), false, readResult),
    );
  });
  app.post("/pay", async (req, res) => {
    const { version } = parse(payBody, req.body);
    res.json(
      await authenticated(db, req.headers.cookie, clock(), true, (tx, id) =>
        pay(tx, id, version),
      ),
    );
  });
  app.use(handleError);
  return app;
}
