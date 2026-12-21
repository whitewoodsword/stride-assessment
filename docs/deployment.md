# 部署与验收

运行环境为 Node.js 24 和 PostgreSQL（本地 17，Railway 18）。Vite 构建静态资源，Express 在同一域名下提供网页和 API。不要只发布 dist 目录，否则问卷无法保存。

## Railway

1. 在[免费或试用工作区](https://docs.railway.com/pricing/free-plan)创建项目，添加官方 PostgreSQL 和一个 Web 服务。保留数据库持久卷，数据库只走私网。免费额度耗尽时演示可能暂停。
2. 参考[部署配置](../.railway/railway.ts)设置 Web 服务。将 `DATABASE_URL` 引用到 `${{Postgres.DATABASE_URL}}`，设置 `NODE_ENV=production`、`PORT=3000` 和 `RAILPACK_NODE_NPM_INSTALL=npm ci --include=dev --legacy-peer-deps`。
3. 为 Web 服务生成指向端口 3000 的公网域名。首次启动前需有 `RAILWAY_PUBLIC_DOMAIN` 或手动指定 HTTPS 的 `APP_ORIGIN`。若在首次发布后才分配域名，请重新部署。
4. 使用 Railpack，构建命令为 `npm run build`，发布前执行 `npm run migrate`，启动命令为 `npm start`。健康检查路径为 `/healthz`，超时 120 秒。连接 GitHub 仓库 main 分支发布。首次部署后用虚构数据验收。

## Render

[使用此仓库创建 Blueprint](https://dashboard.render.com/blueprint/new?repo=https://github.com/whitewoodsword/stride-assessment) 时选择 main 分支。先查看资源预览，确认是一个免费 Web 服务和一个免费数据库。若要求绑卡、账户配额不足或需要付费，请停止创建。

[render.yaml](../render.yaml) 按 [Render Blueprint 规范](https://render.com/docs/blueprint-spec)配置同地区服务，数据库不接受外部 IP 连接。内部数据库连接串由平台注入。服务启动时运行 Prisma 迁移，再启动 Express。外部源默认取 [RENDER_EXTERNAL_URL](https://render.com/docs/environment-variables)，自定义域名需设置 APP_ORIGIN 为实际 HTTPS 源。在 Render 控制台手动发布通过 CI 的后续版本。

[免费实例限制](https://render.com/docs/free)包括 Web 服务在 15 分钟无访问后休眠，首次唤醒可能需要约一分钟。免费数据库创建 30 天后过期。请仅用于短期演示，使用虚构数据。

## 其他 Node 主机

1. 设置 NODE_ENV 为 production、APP_ORIGIN 为实际的 HTTPS 源、DATABASE_URL 为专用 PostgreSQL 连接地址。不要在前端环境变量中放入连接串。
2. 在仓库根目录运行 `npm ci --include=dev --legacy-peer-deps` 和 `npm run build`。保留 Prisma CLI 和 tsx，以便迁移和启动。
3. 核对连接地址指向专用库，执行 `npm run migrate && npm start`。应用读取 PORT，默认 3000。由主机在入口终止 TLS。
4. 用 `GET /healthz` 检查服务就绪状态。成功返回 200 和 `{"ok":true}`，数据库或测评表不可用时返回 503。探测不会建立会话。首次发布后按 [README](../README.md) 走完一次免费和模拟开通流程。

## 验收凭证

匿名会话有效期 7 天。使用独立虚构数据创建测试用户，将 Cookie 通过非公开渠道交给评审。切勿把 sessionId 放进 Git、CI 日志、页面地址或公开文档。过期后重新创建演示会话。
