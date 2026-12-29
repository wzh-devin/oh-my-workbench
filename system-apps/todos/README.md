# 待办

独立应用，系统目录键为 `todos`。一个只读容器运行 Go 服务，同时提供 React 页面、浏览器 API 和私网操作。数据保存在独立 PostgreSQL 库中。平台只负责目录、配置、运行、身份与操作授权。平台工作区与本目录可以分别构建。

## 构建

工作台从 [omw.json](omw.json) 读取应用标识、端口、环境变量和权限。[Dockerfile](Dockerfile) 在构建容器内安装锁定依赖、检查类型、编译 React 和 Go，再从 [Go 操作注册表](api/internal/service/todos/agent_app.go) 导出操作。规则引擎与过滤器使用[本地 SDK 快照](sdk/rules/README.md)，前后端共用[待办规则](api/contracts/rules/todos.json)。

在工作台根目录的 `.env.local` 设置 `DEV_SYSTEM_APPS=true`，把 `todos` 加入 `DEV_SYSTEM_APP_IDS` 以启用待办的构建节点及本地镜像仓库。启动工作台会恢复已发布的版本，不会拉取源码或构建待办。

按[系统应用接入说明](../README.md)启用构建节点，在应用市场安装「待办」。在「版本发布」中使用默认的 `system-apps/todos` 源码，点击「配置新版本」，按[配置示例](.env.example)核对变量和权限后构建并部署。

## 安装与升级

1. 首次安装准备独占 PostgreSQL 库及有迁移权限的角色。在节点策略中为当前安装批准数据库主机、端口与对应 IPv4。
2. 在「版本发布」检查来源更新，确认要构建的源码。仅构建时保留当前运行版本。
3. 按 [.env.example](.env.example) 填写 `DATABASE_URL` 和 `TZ`。工作台自动提取 PostgreSQL 主机和端口。镜像包含系统根证书。原先通过 `DB_CA_FILE` 提供私有证书的部署，需改为在配置中填写 `DATABASE_CA`，值为 PEM 证书的单行 Base64。数据库连接串中的主机需匹配证书。
4. 按需确认权限并「保存并发布」。工作台注入端口、部署标识和身份验证公钥。就绪检查通过后切换流量。首次经网关验证的用户绑定数据库，跨应用调用不能初始化归属。

[操作导出程序](api/cmd/actions/main.go) 将每项操作绑定到同名权限。下表列出工作台使用的四项，其他操作可单独授权。待办页面支持导入包含 `todoLists` 和 `todos` 的本地 JSON 存档，最大 16 MiB。

| 授权 | 工作台用途 |
|---|---|
| `todo.summary` | 清单和任务统计、今日焦点 |
| `todo.activity` | 最近创建的 100 条任务与最多 100 条到期未完成任务的去重合集，供最近记录和通知使用 |
| `todo.create` | 看板快速创建、邮件转待办。邮件只传标题和来源编号 |
| `todo.set_done` | 按记录版本更新完成状态 |

Agent 能力按清单逐项授权。工作台仅识别可信目录的安装。直接上传同名包不会自动接管看板。需要导入本地存档时，在待办页面选择包含 `todoLists` 和 `todos` 的 JSON 文件，最大 16 MiB。该功能不接收平台文件路径。

## 备份与恢复

停用应用并确认无在途写入。用有权限的 PostgreSQL 客户端备份完整专属库，包括迁移记录、归属及请求去重表。备份放到受控目录，单独保管运行配置、证书和镜像摘要。目标必须是另建的空库。

```sh
umask 077
pg_dump --format=custom --file=todos.dump "$DATABASE_URL"
pg_restore --exit-on-error --single-transaction --no-owner --no-acl \
  --dbname="$RESTORE_DATABASE_URL" todos.dump
```

在隔离环境中用原工作区身份和匹配的应用版本验证副本。核对清单、任务、步骤、到期提醒和请求去重。完成核验后再切换连接并发布，保持单一写入入口。回退部署只切换制品和配置，数据库恢复需单独进行。平台开发库不参与应用初始化或恢复。
