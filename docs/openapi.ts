import { z } from "zod";
import {
  emptyBody,
  payBody,
  errorBody,
  progress,
  receipt,
  report,
  resetBody,
  stepBody,
} from "../server/contracts";

const models = {
  Empty: emptyBody,
  Pay: payBody,
  Error: errorBody,
  Progress: progress,
  Receipt: receipt,
  Report: report,
  Reset: resetBody,
  Step: stepBody,
};
type Model = keyof typeof models;
const schemas = Object.fromEntries(
  Object.entries(models).map(([key, schema]) => {
    const { $schema, ...json } = z.toJSONSchema(schema);
    return [key, json];
  }),
);
const json = (name: Model, examples?: Record<string, unknown>) => ({
  "application/json": {
    schema: { $ref: "#/components/schemas/" + name },
    ...(examples
      ? {
          examples: Object.fromEntries(
            Object.entries(examples).map(([key, value]) => [key, { value }]),
          ),
        }
      : {}),
  },
});
const body = (name: Model, examples: Record<string, unknown>) => ({
  required: true,
  content: json(name, examples),
});
const headers = {
  "Cache-Control": { schema: { type: "string", const: "private, no-store" } },
};
const ok = (
  description: string,
  name: Model,
  examples: Record<string, unknown>,
) => ({ description, headers, content: json(name, examples) });
const err = (description: string) => ({
  description,
  headers,
  content: json("Error"),
});
const common = {
  422: err("INVALID_INPUT，参数无效或包含查询参数"),
  500: err("INTERNAL_ERROR，响应不含堆栈、原始输入或数据库错误"),
};
const auth = {
  ...common,
  401: err("SESSION_REQUIRED，凭证缺失、无效或已过期"),
};
const write = {
  ...common,
  400: err("INVALID_JSON"),
  403: err("ORIGIN_REJECTED"),
  413: err("PAYLOAD_TOO_LARGE"),
  415: err("JSON_REQUIRED"),
};
const fresh = { version: 0, step: 0 };
const partial = {
  version: 3,
  step: 3,
  goal: "loss",
  sex: "Female",
  age: 34,
  heightCm: 165,
  weightKg: 68,
};
const finished = { ...partial, step: 5, version: 5, targetKg: 62, activity: 2 };
const free = {
  version: 5,
  goal: "loss",
  bmi: 24.98,
  weightKg: 68,
  targetKg: 62,
  subscriptionStatus: "FREE",
  unlockRequired: true,
};
const paid = {
  ...free,
  subscriptionStatus: "PAID",
  unlockRequired: false,
  dailyKcal: 1889,
  algorithmVersion: "stride-demo-v1",
  targetDate: "2027-06-07",
  curve: Array.from({ length: 13 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 11, 21 + 14 * i)).toISOString().slice(0, 10),
    weightKg: 68 - i * 0.5,
  })),
};
export const api = {
  openapi: "3.1.0",
  info: {
    title: "Stride · 匿名健康测评",
    version: "0.1.0",
    description:
      "本地演示 API。会话由同源 Cookie 标识，写操作只接受不超过 8 KiB 的 JSON。所有操作均不接受查询参数。支付为模拟开通。",
  },
  security: [{ sessionId: [] }],
  components: {
    securitySchemes: {
      sessionId: { type: "apiKey", in: "cookie", name: "sessionId" },
    },
    schemas,
  },
  paths: {
    "/api/session": {
      post: {
        operationId: "ensureSession",
        summary: "创建匿名会话或恢复有效会话",
        security: [{}, { sessionId: [] }],
        requestBody: body("Empty", { start: {} }),
        responses: {
          ...write,
          200: ok("复用当前会话", "Progress", { partial }),
          201: {
            ...ok("创建用户、会话、空测评与免费订阅", "Progress", { fresh }),
            headers: {
              ...headers,
              "Set-Cookie": {
                description:
                  "sessionId=<opaque>; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800",
                schema: { type: "string" },
              },
            },
          },
        },
      },
    },
    "/api/assessment": {
      get: {
        operationId: "getProgress",
        summary: "读取连续完成的答案，不返回报告",
        responses: {
          ...auth,
          200: ok("恢复进度", "Progress", { fresh, partial, finished }),
        },
      },
      patch: {
        operationId: "saveStep",
        summary: "按版本保存一步，第五步自动计算并保存报告",
        requestBody: body("Step", {
          chooseGoal: { step: 1, version: 0, goal: "loss" },
          profile: { step: 2, version: 1, sex: "Female", age: 34 },
          measure: { step: 3, version: 2, heightCm: 165, weightKg: 68 },
          target: { step: 4, version: 3, targetKg: 62 },
          activity: { step: 5, version: 4, activity: 2 },
        }),
        responses: {
          ...auth,
          ...write,
          200: ok("返回最新进度，重复提交相同答案不增加版本", "Progress", {
            partial,
            finished,
          }),
          409: err("VERSION_CONFLICT 或 STEP_OUT_OF_ORDER"),
        },
      },
    },
    "/api/assessment/reset": {
      post: {
        operationId: "resetAssessment",
        summary: "清空测评和旧报告，保留订阅",
        requestBody: body("Reset", { reset: { version: 5 } }),
        responses: {
          ...auth,
          ...write,
          200: ok("空测评，版本不回退", "Progress", {
            empty: { step: 0, version: 6 },
          }),
          409: err("VERSION_CONFLICT"),
        },
      },
    },
    "/api/result": {
      get: {
        operationId: "readResult",
        summary: "按订阅状态读取最新报告",
        responses: {
          ...auth,
          200: ok("按 subscriptionStatus 区分字段", "Report", { free, paid }),
          409: err("REPORT_NOT_READY"),
        },
      },
    },
    "/pay": {
      post: {
        operationId: "simulatePayment",
        summary: "模拟一次开通，重复调用返回原凭据",
        requestBody: body("Pay", {
          confirmDisplayedReport: { version: 5 },
          simulateLatest: {},
        }),
        responses: {
          ...auth,
          ...write,
          200: ok("首次和重放的结果一致", "Receipt", {
            success: {
              subscriptionStatus: "PAID",
              receiptId: "9d1e941e-79d5-4fa6-9bfe-7449d9b2c036",
              paidAt: "2026-12-21T01:30:00.000Z",
            },
          }),
          409: err("REPORT_NOT_READY 或 VERSION_CONFLICT"),
        },
      },
    },
  },
};
