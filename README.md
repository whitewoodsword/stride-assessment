# 野步 Stride

[![Stride checks](https://github.com/whitewoodsword/stride-assessment/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/whitewoodsword/stride-assessment/actions/workflows/ci.yml)

五步健康测评演示。React 页面和 Express API 同源运行，Prisma 将匿名测评写入 PostgreSQL。关闭页面后可从已保存的步骤继续，模拟支付后可查看能量估算和体重变化图。请仅使用虚构数据，模拟开通不会扣款。

[业务规则与计算依据](./docs/architecture.md) · [数据库关系图](./docs/schema.svg) · [OpenAPI 3.1](./docs/openapi.json) · [AI 使用复盘](./docs/ai-review.md) · [部署说明](./docs/deployment.md)

## 在线部署

支持 Railway 的 Node.js 服务和私网 PostgreSQL。应用读取平台分配的 HTTPS 域名，自定义域名可用 `APP_ORIGIN` 指定。详见[部署与验收](./docs/deployment.md)。

## 本地启动

在项目根目录打开 PowerShell。已在 Windows、Node.js 24 上验证。首次安装需要联网下载依赖。

```powershell
npm.cmd ci --legacy-peer-deps
npm.cmd run dev
```

已有依赖时只需第二条命令。看到 `Stride API ready` 后，保持该终端运行，打开 [Stride 本地演示](http://127.0.0.1:3000)。开发命令在启动前构建页面，修改前端后重新执行 `npm run build` 并刷新浏览器即可。停止服务按 Ctrl+C。

开发模式自动启动本机 PostgreSQL 17 并应用迁移，无需 Docker。数据与随机密码保存在已被 Git 忽略的 `.local/stride-pg17/`。重启服务后仍可用原 Cookie 恢复进度。匿名会话从创建起有效 7 天。演示服务每小时清理过期数据。

## 浏览器验收

1. 在新的隐私窗口选择 Lose weight，选择 Female，填写 34 岁、165 cm、68 kg。切换 Imperial 后再切回 Metric，检查数值是否保留。
2. 完成第 3 步后刷新，应恢复到第 4 步。填写目标 62 kg，选择 3–4 workouts。免费报告显示 BMI 24.98 和目标体重。
3. 选择 Unlock full report，再点 Simulate payment · $0。确认出现热量估算、起止日期和曲线。刷新后仍应显示完整报告。
4. 用 Edit answers 回改答案。Start over 会要求确认，清空问卷和报告，保留本次会话的会员权益。体验新免费用户请换独立的浏览器配置文件或新隐私会话。

页面只持久化单位偏好，问卷答案以服务端最后一次成功保存为准。网络异常时当前表单可重试，版本冲突会提示重新加载最新答案。首页样例不会写入测评或触发模拟开通。

## 在另一个 PowerShell 窗口重放

以下命令仅把 Cookie 保存在当前 PowerShell 会话内。第 3 步之后可停下、重启服务再执行余下命令，用相同的 `$browser` 验证断点恢复。

```powershell
$base = "http://127.0.0.1:3000"
$state = Invoke-RestMethod -Uri "$base/api/session" -Method Post -ContentType "application/json" -Body '{}' -SessionVariable browser
$options = @{ WebSession = $browser; ContentType = "application/json"; ErrorAction = "Stop" }
function Save-StrideStep([hashtable]$answer) {
    $answer.version = $state.version
    Invoke-RestMethod @options -Uri "$base/api/assessment" -Method Patch -Body ($answer | ConvertTo-Json -Compress)
}
$state = Save-StrideStep @{ step = 1; goal = "loss" }
$state = Save-StrideStep @{ step = 2; sex = "Female"; age = 34 }
$state = Save-StrideStep @{ step = 3; heightCm = 165; weightKg = 68 }

$state = Invoke-RestMethod @options -Uri "$base/api/assessment"
$state
$state = Save-StrideStep @{ step = 4; targetKg = 62 }
$state = Save-StrideStep @{ step = 5; activity = 2 }
Invoke-RestMethod @options -Uri "$base/api/result"
$first = Invoke-RestMethod @options -Uri "$base/pay" -Method Post -Body '{}'
$again = Invoke-RestMethod @options -Uri "$base/pay" -Method Post -Body '{}'
$first.receiptId -eq $again.receiptId
Invoke-RestMethod @options -Uri "$base/api/result" | ConvertTo-Json -Depth 4
```

恢复时应看到 `step = 3`。第一次请求报告返回 `FREE`，没有热量、日期或曲线。两次支付的凭据比较返回 `True`。重新读取报告返回 `PAID`，本例包含 1889 kcal 的演示估算、计算日后第 168 天的目标日期和 13 个曲线点。日期按 UTC 计算。所有估算仅用于展示软件流程，不构成健康建议。

## 验证

首次运行浏览器测试需要安装 Playwright 对应的 Chromium Headless Shell。Windows 在项目根目录执行一次 `npm.cmd run setup:browser`。Ubuntu 可执行 `npx playwright install --with-deps --only-shell chromium` 安装系统依赖和浏览器。之后只需运行一条命令。

```powershell
npm.cmd test
```

测试命令会生成 Prisma Client、检查 TypeScript、用 Vite 构建生产资源并运行全部 Vitest 用例。浏览器测试通过随机回环端口访问本次构建、真实 API 和临时 PostgreSQL，运行时无需启动开发服务。各套集成测试都有独立的临时数据库，不使用开发数据或外部数据库。

- `npm run test:core` 运行不需要浏览器的用例，适合快速核对计算与 API。
- `npm run test:browser` 构建并只跑浏览器用例。断网场景在客户端丢弃指定响应，写入仍由真实服务完成。

| 测试 | 核心风险与覆盖场景 |
| --- | --- |
| [计算](./tests/estimate.test.ts) | 防止公式、舍入和日期偏差，覆盖缺失值、范围边界、目标方向、维持和极端值 |
| [前端](./tests/frontend.test.tsx) | 检查单位换算、回填、维持体重、样例与真实报告的操作区别及付费字段渲染 |
| [浏览器](./tests/browser.test.ts) | 验证关闭标签后恢复、免费响应字段、会员刷新、双标签冲突、提交或支付回包丢失、Cookie 丢失、窄屏布局和资源缓存 |
| [真实 HTTP 与数据库](./tests/api.test.ts) | 防止丢进度、越权和重复支付，覆盖断点、过期、乱序、并发更新、重测、错误输入、会员隔离和重复支付 |
| [数据库](./tests/schema.test.ts) | 防止迁移漂移和部分写入，验证空库、重复迁移、约束、版本冲突、回滚和支付唯一性 |
| [接口契约](./tests/contracts.test.ts) | 防止实现与文档约定偏离，校验 OpenAPI 文件、示例、未知字段和非法数值 |

桌面 Edge 已手动验证完整流程。自动化使用 Chromium 的桌面与 320 px 窄屏视口，另用固定样例检查过 375、390 和 414 px 的布局。真实手机的软键盘、Safari、Firefox 与公网代理环境尚未实测。挑战采用模拟支付，测试范围不含第三方支付网关。

### 持续集成

[Stride checks](./.github/workflows/ci.yml) 在 push、pull request 或手动触发时，在 Ubuntu 和 Windows 上分别安装锁定依赖与浏览器、校验 Prisma 模型并执行 `npm test`。任务只需仓库读取权限，无需生产数据库或部署密钥。可查看[各次运行结果](https://github.com/whitewoodsword/stride-assessment/actions/workflows/ci.yml)。

### 通过 cURL 重放模拟支付

在隔离的演示会话完成问卷后，用环境变量 `STRIDE_SESSION` 提供该会话的 sessionId，勿将 Cookie 值提交到仓库。以下为 Bash 示例。浏览器会发送当前报告的版本，版本过期时会收到 409 并要求先加载最新答案。示例传入 `{}` 表示对当前最新的完整报告模拟开通。

```bash
base=http://127.0.0.1:3000
curl -fsS -b "sessionId=${STRIDE_SESSION:?}" "$base/api/result"
curl -fsS -b "sessionId=$STRIDE_SESSION" -H "Content-Type: application/json" -d '{}' "$base/pay"
curl -fsS -b "sessionId=$STRIDE_SESSION" -H "Content-Type: application/json" -d '{}' "$base/pay"
curl -fsS -b "sessionId=$STRIDE_SESSION" "$base/api/result"
```

两次开通应返回相同的 receiptId 和 paidAt。没有现成测试凭证时，可直接用上方的 PowerShell 全流程生成独立会话。

## 使用单独的数据库

仅在准备好专用 PostgreSQL 后配置 `DATABASE_URL`。先执行 `npm run build`，确认目标库后执行 `npm run migrate`，再执行 `npm start`。生产模式还需设置 `NODE_ENV=production` 和实际的 HTTPS `APP_ORIGIN`。端口可用 `PORT` 指定。请勿提交 .env、Cookie 或数据库密码。
