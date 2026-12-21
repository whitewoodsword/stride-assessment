import { describe, expect, it } from "vitest";
import { createRailwayContext, project } from "railway/iac";
import plan from "../.railway/railway";
import { resolveOrigin } from "../server/origin";

describe("Allowed web origin", () => {
  it("keeps the local demo on loopback", () => {
    expect(resolveOrigin({}, 3040)).toBe("http://127.0.0.1:3040");
  });

  const prod = { NODE_ENV: "production" };
  it("uses the assigned Railway HTTPS domain", () => {
    expect(
      resolveOrigin(
        { ...prod, RAILWAY_PUBLIC_DOMAIN: "example.up.railway.app" },
        3000,
      ),
    ).toBe("https://example.up.railway.app");
  });
  it("normalizes Render's URL", () => {
    expect(
      resolveOrigin(
        { ...prod, RENDER_EXTERNAL_URL: "https://EXAMPLE.onrender.com/" },
        3000,
      ),
    ).toBe("https://example.onrender.com");
  });
  it("prefers an explicit custom domain", () => {
    expect(
      resolveOrigin(
        {
          ...prod,
          APP_ORIGIN: "https://stride.example:443/",
          RAILWAY_PUBLIC_DOMAIN: "example.up.railway.app",
        },
        3000,
      ),
    ).toBe("https://stride.example");
  });
  it.each([
    undefined,
    "http://example.com",
    "https://x@example.com",
    "https://example.com/path",
    "https://example.com?q=1",
    "https://example.com#me",
  ])("rejects unsafe production setting %s", (APP_ORIGIN) => {
    expect(() => resolveOrigin({ ...prod, APP_ORIGIN }, 3000)).toThrow();
  });
});

it("links Railway to a private database and migrates before starting", async () => {
  const config = await plan(createRailwayContext(), project);
  expect(config).toMatchObject({
    resources: [
      { engine: "postgres", name: "Postgres" },
      {
        deploy: {
          preDeployCommand: ["npm run migrate"],
          startCommand: "npm start",
          healthcheckPath: "/healthz",
        },
        variables: {
          DATABASE_URL: {
            type: "reference",
            resource: "database.Postgres",
            output: "DATABASE_URL",
          },
        },
      },
    ],
  });
});
