import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import request from "supertest";
import type { Server } from "node:http";
import { temporaryPostgres } from "../scripts/postgres";
import { createApp } from "../server/app";
import { pruneExpired, lifetimeMs } from "../server/session";
import { report, progress, receipt } from "../server/contracts";

const start = Date.parse("2026-12-21T01:30:00Z");
let now = start,
  db: Awaited<ReturnType<typeof temporaryPostgres>>,
  server: Server;
const origin = "https://demo.example";
const api = () => request(server);
const assessment = "/api/assessment";
const result = "/api/result";
const steps = [
  { step: 1, version: 0, goal: "loss" },
  { step: 2, version: 1, age: 34, sex: "Female" },
  { step: 3, version: 2, heightCm: 165, weightKg: 68 },
  { step: 4, version: 3, targetKg: 62 },
  { step: 5, version: 4, activity: 2 },
];
const patch = (cookie: string, body: object) =>
  api().patch(assessment).set("Cookie", cookie).send(body);
const get = (cookie: string, url = result) =>
  api().get(url).set("Cookie", cookie);
const pay = (cookie: string) =>
  api().post("/pay").set("Cookie", cookie).send({});
const create = async (count = 0) => {
  const r = await api()
    .post("/api/session")
    .set("Origin", origin)
    .send({})
    .expect(201);
  expect(r.body).toEqual({ step: 0, version: 0 });
  const cookie = r.headers["set-cookie"][0].split(";")[0];
  for (const step of steps.slice(0, count)) {
    const saved = await patch(cookie, step).expect(200);
    expect(progress.parse(saved.body)).toMatchObject({
      version: step.version + 1,
      step: step.step,
    });
  }
  return cookie as string;
};

beforeAll(async () => {
  db = await temporaryPostgres();
  server = createApp(db.db, origin, () => new Date(now)).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
}, 60000);
beforeEach(() => {
  now = start;
});
afterAll(async () => {
  if (server)
    await new Promise<void>((resolve) => server.close(() => resolve()));
  await db?.stop();
}, 20000);

describe("session and progress over HTTP", () => {
  it("uses a digest in storage and sends only a scoped cookie", async () => {
    const r = await api().post("/api/session").send({}).expect(201);
    const raw = r.headers["set-cookie"][0];
    for (const flag of [
      "Path=/",
      "Max-Age=604800",
      "SameSite=Lax",
      "Secure",
      "HttpOnly",
    ])
      expect(raw).toContain(flag);
    const token = raw.split(";")[0].split("=")[1];
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    const tokenHash = createHash("sha256").update(token).digest("hex");
    expect(await db.db.session.count({ where: { tokenHash } })).toBe(1);
    expect(r.text).not.toContain(token);
  });
  it("resumes only saved steps in a new client and expires at seven days", async () => {
    const c = await create(3);
    const r = await api()
      .post("/api/session")
      .set("Cookie", c)
      .send({})
      .expect(200);
    expect(r.headers["set-cookie"]).toBeUndefined();
    expect(r.body).toEqual({
      ...steps[2],
      version: 3,
      goal: "loss",
      sex: "Female",
      age: 34,
    });
    await get(c, assessment).expect(200, r.body);
    await get(c).expect(409);
    await pay(c).expect(409);
    now += lifetimeMs;
    await get(c, assessment).expect(401);
    await api()
      .post("/api/session")
      .set("Cookie", c)
      .send({})
      .expect(201, { step: 0, version: 0 });
  });
  it("prunes expired anonymous records without removing active accounts", async () => {
    const c = await create(5);
    await pay(c).expect(200);
    const tokenHash = createHash("sha256")
      .update(c.split("=")[1])
      .digest("hex");
    const { userId } = await db.db.session.findUniqueOrThrow({
      where: { tokenHash },
    });
    now += lifetimeMs;
    const live = await create(1);
    await pruneExpired(db.db, new Date(now));
    expect(await db.db.assessmentResult.count({ where: { userId } })).toBe(0);
    expect(await db.db.payment.count({ where: { userId } })).toBe(0);
    await get(live, assessment).expect(200);
  });
  it("rejects missing or malformed credentials and injected fields", async () => {
    await api().get(result).expect(401);
    const c = await create();
    await get(c + "; " + c).expect(401);
    await get(c + "0", assessment).expect(401);
    await get(c, assessment + "?userId=1").expect(422);
    await patch(c, { ...steps[0], subscriptionStatus: "PAID" }).expect(422);
    await api().post("/pay").set("Cookie", c).send({ userId: 1 }).expect(422);
    await get(c, assessment).expect(200, { step: 0, version: 0 });
  });
  it("blocks cross-origin writes, malformed JSON, wrong media and oversized requests", async () => {
    await api()
      .post("/api/session")
      .set("Origin", "https://other.example")
      .send({})
      .expect(403);
    await api()
      .post("/api/session")
      .set("Sec-Fetch-Site", "cross-site")
      .send({})
      .expect(403);
    await api().post("/api/session").send("bad").expect(415);
    await api().post("/api/session").type("json").send('{"bad"').expect(400);
    await api()
      .post("/api/session")
      .send({ padding: "x".repeat(8192) })
      .expect(413);
  });
  it("rejects jumps and conflicting writes, but accepts an exact retry", async () => {
    const c = await create();
    expect(
      (await patch(c, { ...steps[2], version: 0 }).expect(409)).body.code,
    ).toBe("STEP_OUT_OF_ORDER");
    const [a, b] = await Promise.all([
      patch(c, steps[0]),
      patch(c, { ...steps[0], goal: "gain" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const saved = a.status === 200 ? a.body : b.body;
    await patch(c, { ...steps[0], goal: saved.goal }).expect(200, saved);
    await patch(c, { ...steps[0], goal: saved.goal, version: 2 }).expect(409);
    await get(c, assessment).expect(200, saved);
  });
  it("rejects invalid input without corrupting the previous step", async () => {
    const c = await create(2);
    for (const heightCm of ["165", null, 225.01, 120])
      await patch(c, { ...steps[2], heightCm }).expect(422);
    await patch(c, steps[2]).expect(200);
    for (const targetKg of [69, 68, 48, 30]) {
      const r = await patch(c, { ...steps[3], targetKg }).expect(422);
      expect(r.body.field).toBe("targetKg");
    }
    expect((await get(c, assessment)).body.step).toBe(3);
  });
});

describe("report and subscription transaction", () => {
  it("rejects checkout from a stale report before writing a receipt", async () => {
    const c = await create(5);
    const confirm = (version: unknown) =>
      api().post("/pay").set("Cookie", c).send({ version });
    await patch(c, { ...steps[4], version: 5, activity: 1 }).expect(200);
    await confirm("6").expect(422);
    const stale = await confirm(5).expect(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
    expect((await get(c).expect(200)).body.subscriptionStatus).toBe("FREE");
    const tokenHash = createHash("sha256")
      .update(c.split("=")[1])
      .digest("hex");
    const { userId } = await db.db.session.findUniqueOrThrow({
      where: { tokenHash },
    });
    expect(await db.db.payment.count({ where: { userId } })).toBe(0);
    const valid = await confirm(6).expect(200);
    await pay(c).expect(200, valid.body);
  });
  it("keeps the previous answers and paid result when an edit fails", async () => {
    const c = await create(5);
    await pay(c).expect(200);
    const before = (await get(c).expect(200)).body;
    const answers = (await get(c, assessment).expect(200)).body;
    await patch(c, { ...steps[2], version: 5, heightCm: 225 }).expect(422);
    await patch(c, { ...steps[3], version: 5, targetKg: 70 }).expect(422);
    await get(c, assessment).expect(200, answers);
    await get(c).expect(200, before);
  });
  it("does not disclose protected fields when a paid flag lacks a receipt", async () => {
    const c = await create(5);
    const before = (await get(c).expect(200)).body;
    const tokenHash = createHash("sha256")
      .update(c.split("=")[1])
      .digest("hex");
    const { userId } = await db.db.session.findUniqueOrThrow({
      where: { tokenHash },
    });
    await db.db.subscription.update({
      where: { userId },
      data: { status: "PAID" },
    });
    await get(c).expect(200, before);
  });
  it("returns an exact free whitelist, unlocks only the current session and replays one receipt", async () => {
    const c = await create(5),
      other = await create(5);
    const free = {
      subscriptionStatus: "FREE",
      unlockRequired: true,
      version: 5,
      bmi: 24.98,
      goal: "loss",
      weightKg: 68,
      targetKg: 62,
    };
    await get(c).expect("Cache-Control", "private, no-store").expect(200, free);
    const replies = await Promise.all(
      Array.from({ length: 6 }, () => pay(c).expect(200)),
    );
    const first = receipt.parse(replies[0].body);
    for (const r of replies) expect(r.body).toEqual(first);
    expect(
      await db.db.payment.count({ where: { receiptId: first.receiptId } }),
    ).toBe(1);
    const paid = report.parse((await get(c).expect(200)).body);
    if (paid.subscriptionStatus !== "PAID") throw Error("not unlocked");
    expect(paid).toMatchObject({
      version: 5,
      bmi: 24.98,
      dailyKcal: 1889,
      targetDate: "2027-06-07",
      unlockRequired: false,
    });
    expect(paid.curve[0]).toEqual({ date: "2026-12-21", weightKg: 68 });
    expect(paid.curve.at(-1)).toEqual({ date: paid.targetDate, weightKg: 62 });
    now += 86400000;
    await patch(c, steps[4]).expect(200);
    await get(c).expect(200, paid);
    await pay(c).expect(200, first);
    await get(other).expect(200, free);
    const restored = (await get(c, assessment)).body;
    expect(restored).toEqual({
      version: 5,
      step: 5,
      age: 34,
      sex: "Female",
      goal: "loss",
      heightCm: 165,
      weightKg: 68,
      targetKg: 62,
      activity: 2,
    });
  });
  it("recalculates on a valid edit and invalidates a conflicting target", async () => {
    const c = await create(5);
    await pay(c).expect(200);
    await patch(c, { ...steps[1], age: 35, version: 5 }).expect(200);
    expect((await get(c)).body).toMatchObject({ version: 6, dailyKcal: 1882 });
    const edit = await patch(c, { step: 1, version: 6, goal: "gain" }).expect(
      200,
    );
    expect(edit.body).toEqual({
      step: 3,
      version: 7,
      goal: "gain",
      heightCm: 165,
      weightKg: 68,
      age: 35,
      sex: "Female",
    });
    await get(c).expect(409);
    await pay(c).expect(409);
    await patch(c, { step: 4, version: 7, targetKg: 70 }).expect(200);
    await patch(c, { step: 5, version: 8, activity: 0 }).expect(200);
    expect((await get(c)).body).toMatchObject({
      subscriptionStatus: "PAID",
      goal: "gain",
      version: 9,
    });
  });
  it("resets progress without resetting the version or paid status", async () => {
    const c = await create(5);
    const paid = await pay(c).expect(200);
    const reset = (version: number) =>
      api().post("/api/assessment/reset").set("Cookie", c).send({ version });
    await reset(4).expect(409);
    await reset(5).expect(200, { step: 0, version: 6 });
    await get(c).expect(409);
    await patch(c, steps[0]).expect(409);
    for (const s of steps)
      await patch(c, { ...s, version: s.version + 6 }).expect(200);
    await pay(c).expect(200, paid.body);
    expect((await get(c)).body.subscriptionStatus).toBe("PAID");
  });
});
