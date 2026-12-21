# Stride · 数据库与 API 设计

**当前进度**　[React 页面](../src/main.tsx)已接入六个后端操作，在本地 Edge 和 PostgreSQL 上完成五步问卷、断点恢复、免费报告、模拟支付与会员解锁验证。启动和重放步骤见 [README](../README.md)。

Vite 将静态文件输出到 dist，Express 从该目录提供页面和资源。[请求模块](../src/api.ts)使用同源 Cookie 和共享 Zod 契约。成功保存后界面前进一步，刷新时按服务端已完成的步数恢复。回改时可按顺序复核已有答案。只有再次获取报告并核对版本和订阅状态后，页面才展示受保护的内容。

[数据库关系图](./schema.svg) · [Prisma 模型](../prisma/schema.prisma) · [迁移 SQL](../prisma/migrations/0001_init/migration.sql) · [OpenAPI 3.1](./openapi.json) · [Zod 契约](../server/contracts.ts)

## 1　数据归属

![匿名测评与订阅关系](./schema.svg)

| 表 | 职责 | 关键限制 |
| --- | --- | --- |
| User | 匿名身份，不收集联系方式 | 用户 ID 仅在服务端使用 |
| Session | 把随机凭证的摘要关联到用户 | 摘要唯一，过期时间必须晚于创建时间。通过 userId 和 expiresAt 索引查找所属会话或清理过期记录 |
| Assessment | 保存七项答案和当前进度 | 每位用户一份。step 表示连续完成的最后一步，version 表示写入版本，二者独立 |
| AssessmentResult | 存 BMI、热量、目标日期、算法版本和计算时间 | 复合外键绑定同一用户、同一版本、第 5 步。旧报告存在时数据库拒绝修改它引用的版本 |
| Subscription | 结果页鉴权依据 | status 映射到数据库的 subscription_status，默认 FREE。重测保持已有会员权益 |
| Payment | 唯一模拟开通凭据 | userId 是主键，receiptId 唯一。仅支持一次开通，无真实账单、扣款、续费和退款 |

**为何分开存输入与结果**　恢复接口只需查询测评。结果接口按权限构造响应，避免把完整报告连同表单一起发给浏览器。当前只保留最新报告。要支持多次测评历史，需要引入独立测评 ID 和历史版本。

**数据生命周期**　会话从创建起有效 7 天，重访不续期。服务端生成 32 字节随机数，原始值只经 `sessionId` Cookie 发给浏览器，库中保存 SHA-256 的 64 位十六进制摘要。Cookie 设置 HttpOnly、SameSite=Lax、Path=/ 和 Max-Age=604800，HTTPS 下加 Secure。过期即拒绝访问，清除 Cookie 或更换浏览器也无法直接恢复。服务每小时清理过期会话，对全部会话已过期的演示用户级联清除测评、报告、订阅与支付凭据。

## 2　六个操作

浏览器同源访问。写操作只收不超过 8 KiB 的未压缩 JSON。有 Origin 时必须匹配部署源，拒绝跨站写入。除建立会话外，所有操作从 Cookie 得到用户，拒绝查询参数和请求体中的额外字段。响应统一设置 `Cache-Control: private, no-store`，不记录原始凭证或完整健康数据。

| 方法与路径 | 请求 | 成功结果 |
| --- | --- | --- |
| POST /api/session | `{}` | 有效会话返回 200 和进度。缺失或过期时在一笔事务内创建用户、会话、空测评和免费订阅，返回 201、Cookie 和初始进度 |
| GET /api/assessment | 无 | 200，返回 step、version 以及已完成的答案。0–4 继续下一步，5 请求报告 |
| PATCH /api/assessment | 下表中任意一步 | 200，返回最新进度。完成第 5 步时在同一事务内计算、保存报告 |
| POST /api/assessment/reset | `{"version":5}` | 200，删除报告和答案，重置 step=0，版本加一。保留会话及订阅 |
| GET /api/result | 无 | 200，按订阅返回摘要或完整报告。未完成返回 409 |
| POST /pay | 页面发送 `{"version":5}`，手动重放可用 `{}` | 200，首次开通或返回原支付凭据。指定版本过期时返回 409。模拟接口不接收金额、卡号、用户 ID 或状态 |

### 分步保存示例

每次仅提交本步数据及**上次响应中的版本**。表中版本假设全程首次顺序填写。单位切换是显示偏好，统一换算成公制再提交。

| 步骤 | PATCH 请求体 | 约束 |
| --- | --- | --- |
| 目标 | `{"step":1,"version":0,"goal":"loss"}` | loss、keep、gain |
| 基础信息 | `{"step":2,"version":1,"sex":"Female","age":34}` | Female 或 Male。年龄 20–75 岁，整数 |
| 身高和当前体重 | `{"step":3,"version":2,"heightCm":165,"weightKg":68}` | 身高 120–225 cm，最多两位小数。体重 30–250 kg，最多一位小数 |
| 目标体重 | `{"step":4,"version":3,"targetKg":62}` | 同体重范围，减重须更低，维持须相等，增重须更高 |
| 运动频率 | `{"step":5,"version":4,"activity":2}` | 0、1、2、3 依次表示每周无运动、1–2 次、3–4 次、5 次以上 |

上述范围是演示输入限制。服务端拒绝字符串数字、非有限值、未知字段及越界值。目标方向在合并现有测评后判断，数据库另有 CHECK 约束。

### 请求冲突与恢复

1. 只按当前用户取行。写入时先锁定测评行并重读已保存状态，比较客户端版本。相同答案的重试可以返回当前快照，不加版本、不重复计算。来自未来的版本或携带不同答案的旧版本返回 409。
2. 提交步号大于已完成步号加一时拒绝跳步。前端仅在保存成功后前进。断网保留未提交输入，重连后重新读取进度。版本冲突时提示用户，禁止静默覆盖。
3. 正常写入按 userId 和 version 条件更新，版本增加一。回改保留仍有效的后续答案。如果更改目标或体重使第 4 步失效，回退到已完成第 3 步，清空目标体重和运动频率。主动提交不合理的新目标则返回 422，不改动旧记录。
4. 修改完成的测评时先删除原报告，再更新答案。若五步依旧完整，同步重算并插入新版本报告。任一步失败则回滚，保留旧答案和旧报告。重置也必须校验版本，避免旧标签页覆盖新一轮测评。
5. SQL 约束保证单行字段合法和外键一致。按步提交、版本自增、到期判断、付费状态与凭据同步仍由服务端事务负责。数据库不会自己计算报告或自动开通会员。

## 3　报告与模拟支付

使用同一会话先请求报告，检查免费响应。免费数据使用字段白名单，禁止返回受保护字段，包括值为 null 的情况。

```json
{"version":5,"goal":"loss","bmi":24.98,"weightKg":68,"targetKg":62,"subscriptionStatus":"FREE","unlockRequired":true}
```

界面据此显示相差 6 kg、约 8.82%。模拟支付时先锁定测评并核对版本与报告。若其他标签已修改测评，页面提交的旧版本会收到 VERSION_CONFLICT，不产生支付记录。手动重放省略版本时以锁定时的最新完整报告为准。然后锁定订阅，首次开通在同一事务内写 Payment 并把订阅改为 PAID。重复请求复用支付凭据。服务端再次鉴权后才返回完整报告。丢失支付响应或结果请求失败时，页面提供重新读取入口，避免重复发起支付。

```json
{
  "version":5,"goal":"loss","bmi":24.98,"weightKg":68,"targetKg":62,
  "subscriptionStatus":"PAID","unlockRequired":false,
  "dailyKcal":1889,"targetDate":"2027-06-07","algorithmVersion":"stride-demo-v1",
  "curve":[
    {"date":"2026-12-21","weightKg":68},
    {"date":"2027-01-04","weightKg":67.5},
    {"date":"2027-01-18","weightKg":67},
    {"date":"2027-02-01","weightKg":66.5},
    {"date":"2027-02-15","weightKg":66},
    {"date":"2027-03-01","weightKg":65.5},
    {"date":"2027-03-15","weightKg":65},
    {"date":"2027-03-29","weightKg":64.5},
    {"date":"2027-04-12","weightKg":64},
    {"date":"2027-04-26","weightKg":63.5},
    {"date":"2027-05-10","weightKg":63},
    {"date":"2027-05-24","weightKg":62.5},
    {"date":"2027-06-07","weightKg":62}
  ]
}
```

服务端在同一数据库快照中检查会话、报告版本、订阅与支付凭据。只有 PAID 且存在支付凭据时才查询完整报告。曲线从已保存的计算日期和版本生成，刷新页面不会改变起点。

### 估算方法与局限

[计算实现](../server/estimate.ts)使用 `stride-demo-v1`。下列活动系数、能量调整、输入范围和变化速度都是产品演示假设。输出仅用于展示，不可作为饮食处方或实际达标承诺。

1. BMI 用体重（kg）除以身高（m）的平方，结果保留两位小数。按 [CDC 的成人 BMI 说明](https://www.cdc.gov/bmi/adult-calculator/bmi-categories.html)，BMI 是筛查指标，不能单独用于诊断。演示模型用未舍入的起始 BMI 限定 18.5–40，目标变化最多为初始体重的 25%。减重目标 BMI 须至少 18.5，增重目标 BMI 须低于 30。
2. 按 [Mifflin 等人的静息能量公式](https://pubmed.ncbi.nlm.nih.gov/2305711/)计算 `R = 10 × 体重(kg) + 6.25 × 身高(cm) − 5 × 年龄 + 常数`，男性常数为 5，女性为 −161。活动档 0–3 对应系数 1.2、1.375、1.55、1.725。减重、维持和增重分别加 −250、0、250。取 `max(R, R × 系数 + 调整量)` 四舍五入为整数，结果超出 1200–5000 kcal/天时返回 422。
3. 从计算时的 UTC 日期开始，按每周 0.25 kg 将体重差换算成天数并向上取整。维持目标以 84 天作为复查点。以实际天数做线性插值，包含首尾共 2–13 个点。该简化模型没有模拟代谢变化。
4. 本例从 2026-12-21 开始，静息能量估算为 1380.25，乘 1.55 后减 250 并取整得到 1889。体重差 6 kg 对应 168 天，目标日期为 2027-06-07。

**重放范例**　[PowerShell 全流程](../README.md)可以从零开始。以下 cURL 示例假设已将完成五步的测试会话保存到本地 Cookie 文件，且已设置 BASE_URL。不要把实际会话写进代码仓库。

```sh
curl -b demo.cookies "$BASE_URL/api/result"
curl -b demo.cookies -H "Content-Type: application/json" -d '{}' "$BASE_URL/pay"
curl -b demo.cookies -H "Content-Type: application/json" -d '{}' "$BASE_URL/pay"
curl -b demo.cookies "$BASE_URL/api/result"
```

两次支付应返回相同的 receiptId 和 paidAt。交付时单独生成一个带虚构数据的已支付测试 sessionId，并核对过期时间。真实支付系统需要独立验证支付提供方的回调，不能沿用此模拟入口。

## 4　错误与前端处理

统一返回 `{"code":"INVALID_INPUT","field":"targetKg","message":"Choose a lower target weight."}`，field 可省略。

| HTTP | code | 前端动作 |
| --- | --- | --- |
| 400 / 413 / 415 | INVALID_JSON、PAYLOAD_TOO_LARGE、JSON_REQUIRED | 修正请求内容或格式，不自动重试 |
| 401 / 403 | SESSION_REQUIRED、ORIGIN_REJECTED | 提示会话已失效或来源被拒绝，避免把旧答案提交给新用户 |
| 409 | VERSION_CONFLICT、STEP_OUT_OF_ORDER、REPORT_NOT_READY | 重新读取进度，显示最新可继续的步骤 |
| 422 | INVALID_INPUT | 保留用户输入，定位出错的字段 |
| 500 | INTERNAL_ERROR | 提示稍后重试，不返回底层异常 |

## 5　复核入口

- `npm run check:design` 验证 Prisma、生成客户端、执行 TypeScript 检查并运行契约与数据库测试。使用独立临时 PostgreSQL，随机本机端口，不使用项目的业务数据库。无需 Docker。
- `npm run contract:export` 从 [Zod 模型](../server/contracts.ts)和[接口定义](./openapi.ts)重新生成 OpenAPI JSON。修改后先导出，再跑检查，避免文档漂移。
- [数据库测试](../tests/schema.test.ts)检查空库迁移、重复部署、模型差异、数值与进度约束、版本竞争、回滚和支付唯一性。[契约测试](../tests/contracts.test.ts)校验请求与响应样例、越权字段及异常输入。
- 当前迁移是**新库初始版本**，替换了未部署的三表草稿。若其他环境已应用过旧的 0001，需另做升级迁移，不能直接重放本文件。
- 首次安装 Chromium 后，`npm test` 会构建生产资源，并运行[计算测试](../tests/estimate.test.ts)、[HTTP 测试](../tests/api.test.ts)、[前端测试](../tests/frontend.test.tsx)、[浏览器测试](../tests/browser.test.ts)及上面的契约和数据库测试。浏览器使用与正式入口相同的 [Express 站点](../server/site.ts)。页面每次重新验证，带内容哈希的静态资源可缓存一年。API 响应不允许缓存。
