import { defineRailway, github, postgres, project, service } from "railway/iac";

export default defineRailway(() => {
  const db = postgres("Postgres");
  const web = service("stride-assessment", {
    source: github("whitewoodsword/stride-assessment", { branch: "main" }),
    build: "npm run build",
    preDeploy: "npm run migrate",
    start: "npm start",
    healthcheck: "/healthz",
    healthcheckTimeout: 120,
    env: {
      NODE_ENV: "production",
      PORT: "3000",
      RAILPACK_NODE_NPM_INSTALL: "npm ci --include=dev --legacy-peer-deps",
      DATABASE_URL: db.env.DATABASE_URL,
    },
  });
  return project("stride-assessment", { resources: [db, web] });
});
