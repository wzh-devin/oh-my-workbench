# 工作台 · 资产

独立系统应用 `assets`。一个容器提供 React 页面、Go API 和后台任务，使用独立的 PostgreSQL 数据库。工作台网关签发浏览器和操作身份。

## 单独运行（本机开发）

如需复用原独立工程的 Docker 卷，请在首次启动前恢复该工程的 `.secrets/standalone/.env`，确保数据库密码和加密密钥与数据卷匹配。

启动 Docker，准备 Node.js 22.13+、pnpm 12.6 和 Go 1.26.5。在资产目录运行以下命令。

```sh
pnpm dev
```

打开 [资产](http://localhost:5287/) 或 [管理存储连接](http://localhost:5287/?view=connections)，也可使用 [127.0.0.1](http://127.0.0.1:5287/)。前端支持热更新，修改 Go 或 `web/dev.mjs` 后按 Ctrl+C 停止并重新运行。仅在 `web/` 下启动 Vite 不会启动 API。

- 命令安装前端依赖、编译 API，并用 Docker Compose 启动专属 PostgreSQL 和 MinIO。首次启动自动创建 `assets-dev` 桶、添加本地连接并检查读写。后续启动保留已保存的配置。
- 四个端口只监听 `127.0.0.1`。页面用 5287，Go API 用 15287，PostgreSQL 用 15487，MinIO 用 15987。通过页面访问 API，开发服务器会签发临时的本地浏览器身份。
- Ctrl+C 同时停止开发服务和容器。数据保存在 `omw-assets-standalone` 的 Docker 卷中，数据库密码、存储密码及凭证密钥保存在 `.secrets/standalone/.env`。请保留此文件，勿提交或分享。
- 该模式面向本机单用户开发，无需登录，使用独立数据。加锁、解锁及跨应用操作仍需工作台。请勿将本地服务转发到公网。

## 接入本地工作台

按[系统应用接入说明](../README.md)启用构建节点，在应用市场安装「资产」。在「版本发布」中使用默认的 `system-apps/assets` 源码，点击「配置新版本」，按[配置示例](.env.example)核对变量和权限后构建并部署。

- `DATABASE_URL` 指向专属空库，首次启动自动建表。应用不导入原工作台数据。私有 CA 可通过 `DATABASE_CA` 提供单行 Base64 编码的 PEM。
- `ASSETS_ENCRYPTION_KEY` 用 `openssl rand -base64 32` 独立生成。请与数据库分开备份并在升级时沿用原密钥。
- `TZ` 使用 IANA 时区名，例如 `Asia/Shanghai`。平台从 PostgreSQL 连接串自动提取数据库地址。
- 在「存储连接」中配置地址和凭据。新版网关仅对已启用的内网存储放行匹配的主机和端口。内网 MinIO 建议使用路径寻址，避免实际请求改用存储桶子域名。
- 需要文档转换或缩略图时设置 `CONVERTER_URL`，新版网关根据该地址核对内网目标。未配置时仍可管理和下载文件。
- 授予 `assets.activity` 后，工作台可读取统计、近期资产摘要和连接异常。受锁保护的内容需要浏览器通过工作台验证，解锁限于当前会话的短期授权。Agent 的上传操作打开浏览器选取文件，聊天附件不会自动传入。

## 开发检查

在 `api/` 运行 `go build ./...` 和 `go vet ./...`。在 `web/` 安装锁定依赖后运行 `pnpm typecheck` 和 `pnpm build`。二次验证使用[工作台验证 SDK](sdk/verification/README.md)，授权范围为当前浏览器会话。规则 SDK 使用 `sdk/rules/` 快照。镜像构建阶段从 Go 操作定义生成权限契约，声明见 [omw.json](omw.json)。
