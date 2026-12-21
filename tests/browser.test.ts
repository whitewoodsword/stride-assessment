import { createServer } from "node:http";
import { once } from "node:events";
import {
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  describe,
  it,
  expect,
} from "vitest";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";
import { temporaryPostgres } from "../scripts/postgres";
import { createSite } from "../server/site";

const server = createServer();
let pg: Awaited<ReturnType<typeof temporaryPostgres>>;
let browser: Browser, context: BrowserContext, page: Page, origin: string;
let crashes: string[] = [];
beforeAll(async () => {
  pg = await temporaryPostgres();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No TCP listener");
  origin = "http://127.0.0.1:" + address.port;
  server.on(
    "request",
    createSite(pg.db, origin, () => new Date("2026-12-21T01:30:00Z")),
  );
  browser = await chromium.launch();
}, 90000);
afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    await pg?.stop();
  }
}, 30000);
beforeEach(async () => {
  crashes = [];
  context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1280, height: 850 },
    reducedMotion: "reduce",
  });
  context.setDefaultTimeout(6000);
  context.on("page", (tab) =>
    tab.on("pageerror", (e) => crashes.push(e.message)),
  );
  page = await context.newPage();
});
afterEach(async () => {
  await context?.close();
  expect(crashes).toEqual([]);
});
const click = (p: Page, name: string | RegExp) =>
  p.getByRole("button", { name, exact: typeof name === "string" }).click();
const enter = (p: Page, label: string, value: string) =>
  p.getByLabel(label, { exact: true }).fill(value);
const visible = (p: Page, text: string | RegExp) =>
  p
    .getByText(text, { exact: typeof text === "string" })
    .first()
    .waitFor({ state: "visible" });
async function noOverflow(p: Page) {
  expect(
    await p.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}
async function profile(p: Page, age = "34") {
  await click(p, "Female");
  await enter(p, "Age", age);
  await click(p, "Continue");
}
async function body(p: Page) {
  await enter(p, "Height", "165");
  await enter(p, "Current weight", "68");
  await visible(p, /Your BMI is 24.98/);
  await click(p, "Continue");
  await visible(p, /Your current weight is 68 kg/);
}
async function complete(p: Page) {
  await p.goto("/");
  await click(p, /Lose weight/);
  await profile(p);
  await body(p);
  await enter(p, "Goal weight", "62");
  await click(p, "Continue");
  await click(p, "3–4 workouts");
  await visible(p, "Your wellness report");
}
async function checkout(p: Page) {
  await click(p, "Unlock full report");
  await click(p, "Simulate payment · $0");
}
describe("production UI over HTTP with PostgreSQL", { timeout: 30000 }, () => {
  it("restores a closed tab, gates the response and persists an unlocked report", async () => {
    await page.goto("/");
    await click(page, "Preview a sample report");
    await visible(page, "Sample wellness report");
    await click(page, "Return to assessment");
    expect(await (await context.request.get("/api/assessment")).json()).toEqual(
      { step: 0, version: 0 },
    );
    await click(page, /Lose weight/);
    await profile(page);
    await body(page);
    await page.close();
    page = await context.newPage();
    await page.goto("/");
    await visible(page, /Your current weight is 68 kg/);
    await enter(page, "Goal weight", "62");
    await click(page, "Continue");
    const free = page.waitForResponse(origin + "/api/result");
    await click(page, "3–4 workouts");
    expect(await (await free).json()).toEqual({
      version: 5,
      bmi: 24.98,
      goal: "loss",
      targetKg: 62,
      weightKg: 68,
      subscriptionStatus: "FREE",
      unlockRequired: true,
    });
    await visible(page, "Your wellness report");
    expect(await page.locator(".chart").count()).toBe(0);
    await click(page, "Unlock full report");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const payment = page.waitForResponse(origin + "/pay");
    await checkout(page);
    const receipt = await payment;
    expect(receipt.request().postDataJSON()).toEqual({ version: 5 });
    expect(receipt.status()).toBe(200);
    await visible(page, "Your full report");
    await page.reload();
    await visible(page, "1,889 kcal/day");
    await visible(page, "Jun 7, 2027");
    expect(await page.locator(".chart circle").count()).toBe(13);
    // A new cookie jar has neither answers nor membership.
    const other = await browser.newPage();
    try {
      await other.goto(origin);
      await visible(other, "What’s your goal?");
      expect((await other.request.get(origin + "/api/result")).status()).toBe(
        409,
      );
    } finally {
      await other.close();
    }
  });
  it("works at 320 px with unit changes, maintenance, checkout and reset", async () => {
    await page.setViewportSize({ width: 320, height: 644 });
    await page.goto("/");
    await visible(page, "What’s your goal?");
    await noOverflow(page);
    await click(page, /Maintain weight/);
    await profile(page, "19");
    await visible(page, /whole age/);
    await enter(page, "Age", "34");
    await click(page, "Continue");
    await enter(page, "Height", "165");
    await enter(page, "Current weight", "68");
    await click(page, "Imperial");
    expect(await page.getByLabel("Inches").inputValue()).toBe("5");
    expect(await page.getByLabel("Current weight").inputValue()).toBe("149.9");
    await noOverflow(page);
    await click(page, "Metric");
    expect(await page.getByLabel("Height").inputValue()).toBe("165");
    await click(page, "Continue");
    await visible(page, "Maintain 68 kg");
    await click(page, "Continue");
    await click(page, "No workouts");
    await visible(page, "Your wellness report");
    await noOverflow(page);
    await click(page, "Unlock full report");
    await visible(page, "Simulate payment · $0");
    await noOverflow(page);
    await click(page, "Simulate payment · $0");
    await visible(page, "Your full report");
    await noOverflow(page);
    const ys = await page
      .locator(".chart circle")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("cy")));
    expect(ys.length).toBeGreaterThan(1);
    expect(new Set(ys).size).toBe(1);
    await click(page, "Start over");
    await click(page, "Clear and restart");
    await visible(page, "What’s your goal?");
    await page.reload();
    await visible(page, "What’s your goal?");
    expect((await context.request.get("/api/result")).status()).toBe(409);
  });
  it("recovers a lost save response without applying a second update", async () => {
    await page.goto("/");
    await click(page, /Gain weight/);
    await page.route(
      "**/api/assessment",
      async (route) => {
        const saved = await route.fetch();
        expect(saved.status()).toBe(200);
        await route.abort("failed");
      },
      { times: 1 },
    );
    await profile(page);
    await visible(page, /couldn’t confirm/);
    expect(await page.getByLabel("Age").inputValue()).toBe("34");
    await click(page, "Continue");
    await visible(page, "Where are you starting?");
    expect(
      await (await context.request.get("/api/assessment")).json(),
    ).toMatchObject({ step: 2, version: 2, age: 34, goal: "gain" });
  });
  it("recovers a stale tab without silently overwriting a different goal", async () => {
    await page.goto("/");
    await visible(page, "What’s your goal?");
    const tab = await context.newPage();
    await tab.goto("/");
    await visible(tab, "What’s your goal?");
    await click(page, /Lose weight/);
    await visible(page, "A little about you.");
    await click(tab, /Gain weight/);
    await visible(tab, /saved answers changed/);
    await click(tab, "Load latest answers");
    await visible(tab, "A little about you.");
    await click(tab, "Back");
    expect(
      await tab
        .getByRole("button", { name: /Lose weight/ })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
  it("prevents simulated checkout against a replaced report", async () => {
    await complete(page);
    await click(page, "Unlock full report");
    const tab = await context.newPage();
    await tab.goto("/");
    await visible(tab, "Your wellness report");
    await click(tab, "Back");
    await click(tab, "No workouts");
    await visible(tab, "Your wellness report");
    await click(page, "Simulate payment · $0");
    await visible(page, /saved answers changed/);
    await click(page, "Load latest answers");
    await visible(page, "Your wellness report");
    await visible(page, /No workouts/);
    expect(
      (await (await context.request.get("/api/result")).json())
        .subscriptionStatus,
    ).toBe("FREE");
  });
  it("retries reading a paid result without a second payment", async () => {
    await complete(page);
    let payments = 0;
    page.on("request", (req) => {
      if (req.url() === origin + "/pay") payments++;
    });
    await page.route("**/api/result", (route) => route.abort(), { times: 1 });
    await checkout(page);
    await visible(page, /couldn’t load the report/);
    await click(page, "Load latest answers");
    await visible(page, "Your full report");
    expect(payments).toBe(1);
  });
  it("checks the saved membership when the payment response is lost after commit", async () => {
    await complete(page);
    let attempts = 0;
    await page.route("**/pay", async (route) => {
      attempts++;
      const committed = await route.fetch();
      expect(committed.status()).toBe(200);
      await route.abort("failed");
    });
    await checkout(page);
    await visible(page, /couldn’t confirm the unlock/);
    expect(
      await page
        .getByRole("button", { name: "Unlock full report" })
        .isDisabled(),
    ).toBe(true);
    await click(page, "Load latest answers");
    await visible(page, "Your full report");
    expect(attempts).toBe(1);
  });
  it("requires a fresh session after cookie loss and never copies previous answers", async () => {
    await page.goto("/");
    await click(page, /Lose weight/);
    await visible(page, "A little about you.");
    await context.clearCookies();
    await profile(page);
    await visible(page, /session has expired/);
    await click(page, "Start new session");
    await visible(page, "What’s your goal?");
    expect(await (await context.request.get("/api/assessment")).json()).toEqual(
      { step: 0, version: 0 },
    );
  });
  it("checks readiness without creating a session or disclosing database details", async () => {
    const response = await context.request.get("/healthz");
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers()["set-cookie"]).toBeUndefined();
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect((await context.request.get("/api/assessment")).status()).toBe(401);
  });
  it("serves one compressed cover, revalidates HTML and never caches answers", async () => {
    const images: string[] = [];
    page.on("response", (res) => {
      if (
        res.request().resourceType() === "image" &&
        res.url().includes("trail-")
      )
        images.push(res.url());
    });
    const html = await page.goto("/");
    await visible(page, "What’s your goal?");
    expect(html?.headers()["cache-control"]).toContain("no-cache");
    expect(html?.headers()["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    expect(images).toHaveLength(1);
    const cover = await context.request.get(images[0]);
    expect(cover.headers()["content-type"]).toBe("image/webp");
    expect(cover.headers()["cache-control"]).toContain("immutable");
    expect((await cover.body()).length).toBeLessThan(500000);
    expect(
      (await context.request.get("/api/assessment")).headers()["cache-control"],
    ).toContain("no-store");
  });
});
