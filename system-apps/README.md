# 系统应用

工作台随源码提供以下四个应用。每个目录都是可单独构建、发布和迁出的完整工程。

| 应用 | 应用标识 | 在工作台仓库中的 Git 构建目录 |
| --- | --- | --- |
| [待办](todos/README.md) | `todos` | `system-apps/todos` |
| [记事本](notes/README.md) | `notes` | `system-apps/notes` |
| [邮箱](mail/README.md) | `mail` | `system-apps/mail` |
| [资产](assets/README.md) | `assets` | `system-apps/assets` |

## 在工作台使用

1. 启动 Docker，在工作台根目录的 `.env.local` 设置 `DEV_SYSTEM_APPS=true` 和 `DEV_SYSTEM_APP_IDS=todos,notes,mail,assets`。可按需缩小允许使用构建节点的名单。
2. 正常启动工作台，在「应用 → 应用市场」安装所需的系统应用。平台从本目录读取清单，安装后进入「版本发布」，无需事先构建系统包。
3. 点击「配置新版本」，按应用的 `.env.example` 填写独立数据库和密钥，核对权限后构建并部署。也可在更多发布操作中选择「仅构建版本，不部署」。启动工作台、查看来源和安装应用都不会执行 Dockerfile。

平台默认使用本目录下的对应工程。已有安装保留原编号和手动设置的来源。要从旧目录切换到仓内源码，在「版本发布 → 修改来源」中选择对应目录的绝对路径。使用 Git 时填写工作台仓库、分支和上表的相对路径。单独部署和离线系统包见[系统应用协议](../contracts/application/README.md#随平台交付的系统应用)。

## 维护与迁出

- 目录名须与 `omw.json` 的 `id` 一致。每个应用以自己的目录为 Docker 构建上下文，独立维护 `api/`、`web/`、依赖锁文件、数据库迁移和 `Dockerfile`。
- 共享 SDK 在工作台的 `packages/` 维护。按应用升级 `sdk/` 快照和锁文件，避免构建时读取工程目录外的源码。迁出时可直接复制应用目录，保留应用标识，并在「版本发布」修改来源。
- 邮箱和资产还支持在各自目录运行 `pnpm dev`。如需沿用旧独立开发环境的 Docker 卷，首次启动前须在新目录恢复对应的 `.secrets/standalone/.env`。该文件与数据卷配套，不能用新密钥替代。请勿提交本机配置、密钥、数据和构建产物。
