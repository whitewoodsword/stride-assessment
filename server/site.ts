import express from "express";
import { fileURLToPath } from "node:url";
import type { PrismaClient } from "@prisma/client";
import { createApp } from "./app";

export function createSite(
  db: PrismaClient,
  origin: string,
  clock?: () => Date,
) {
  const site = express();
  site.disable("x-powered-by");
  site.use((_req, res, next) => {
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Content-Type-Options", "nosniff");
    res.set(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    next();
  });
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  site.get("/healthz", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await db.$queryRaw`SELECT 1 FROM "Assessment" LIMIT 1`;
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });
  // Only Vite's content-hashed assets can be cached across releases.
  site.use(
    "/assets",
    express.static(fileURLToPath(new URL("../dist/assets/", import.meta.url)), {
      immutable: true,
      maxAge: "1y",
      index: false,
      redirect: false,
    }),
  );
  site.get(["/", "/index.html"], (_req, res) => {
    res.set("Cache-Control", "no-cache");
    res.sendFile("index.html", { root: dist });
  });
  site.use(createApp(db, origin, clock));
  return site;
}
