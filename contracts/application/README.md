# 独立应用协议 1

[清单](manifest.schema.json)、[操作](action.schema.json)和[外部目录](catalog.schema.json)使用 JSON Schema 2020-12。发布包在根目录放 manifest.json，采用 UTF-8，最大 1 MiB。应用管理 API 接受 ZIP、tar.gz 和 tgz，压缩后最多 64 MiB，解压最多 5000 个文件、单文件 50 MiB、总计 200 MiB。静态组件以外的服务代码由镜像交付。包内禁止链接、绝对路径、父目录、密钥和数据备份。平台拦截常见敏感文件名，发布者仍须检查公开内容。

## 应用简介

应用可在 `omw.json` 中声明顶层字段 `description`，最多 200 个字符。构建会将它写入 `manifest.json`，手动打包时也可直接声明。安装前，系统应用展示预置包的简介，外部应用展示目录中的 `summary`。安装后，市场按图标相同的版本规则读取发布清单，缺少简介时使用已保存的应用摘要。两者都为空时省略简介。「我的应用」优先使用已保存的应用摘要，缺省时读取版本简介。通过问号查看详情。

## 应用图标

在应用根目录的 `omw.json` 中可选填顶层字段 `icon`。使用 `"icon": "lucide:notebook-pen"` 选择[支持的 Lucide 图标](manifest.schema.json)，或用 `"icon": "./assets/icon.png"` 指向项目内的正方形 PNG（边长最多 256 像素，文件最多 32 KiB）。不支持外部 URL、SVG 或指向项目外的路径。

构建时将 PNG 嵌入发布清单，无需应用提供图片服务。手动打包的 `manifest.json` 和可信目录 `catalog.json` 的应用条目接受同一组 `lucide:` 标识或 `data:image/png;base64,` 开头的 PNG 数据。目录图标用于安装前展示。

首次发布前显示已安装包或最新上传版本的图标。发布后以当前部署为准，停用保留图标，回退恢复目标版本的图标。修改源码声明后需重新构建并发布。省略字段时显示通用图标。

## 应用版本号

在「版本发布」配置新版本、仅构建、拉取镜像、手动导入系统包、上传部署包或调用 `publish_app` 时，可填写形如 `v1.0.0` 的版本号。每段为 1 至 9 位十进制数，不允许多余的前导零。默认从 `v1.0.0` 开始，按应用已登记的最高版本递增补丁号。升级前的历史版本按原登记编号迁移，原 `r1` 对应 `v1.0.0`，原 `r4` 对应 `v1.0.3`。

版本号在同一应用内唯一。相同制品复用原版本号，修改配置只生成配置快照。部署记录关联应用版本与当次生效的配置，回退按部署记录选择。系统包及外部目录保留各自的包版本和摘要。

- `POST /api/sub-apps/{id}/source/build`、工作区工具 `publish_app` 和 `POST /api/sub-apps/market/{key}/prepare` 支持 JSON 字段 `releaseVersion`。`POST /api/sub-apps/{id}/releases` 接受同名 multipart 表单字段。省略时自动编号。版本号格式错误返回 400，重名返回 409，已开始的流式或后台构建通过任务结果报告错误。
- 应用详情的 `nextReleaseVersion` 为建议值，提交时仍会检查重名。应用摘要返回 `liveVersion` 和 `pendingVersion`，制品返回 `version` 字符串，部署记录返回 `releaseVersion`。应用自身的整数 `version` 仍用于并发控制。

## 用 Agent 创建应用

在有工作区的会话中描述需要的功能并说明是否发布。例如，“当我输入书名直接保存，做一个只在本机浏览器存储的阅读清单，并发布到工作台”。也可以指定全栈应用和需要的外部服务，只提供变量名与用途。

1. `create_app` 在当前会话的工作区生成 `apps/<slug>-<唯一编号>`，返回 `projectRoot`。参数包括 `name`、`slug`、`summary`、`template` 和可选的服务端 `env` 声明。每项仅含 `key`、`required`、`secret`。创建项目不会占用子域名或在应用中心登记应用。已安装的应用或当前工作区内已有的同标识草稿不能重复创建。
2. 修改已有应用先用 `inspect_app` 查询 `overview`，在当前工作区返回的 `projectRoot` 内继续开发。未发布草稿沿用原目录。静态升级全栈时保留 `public/` 和应用标识，在原目录添加服务文件并更新清单。用 `source` 对比源码与线上版本。

   在工作区读取 `AGENTS.md`、`omw.json`、页面和 SDK，开发并在会话沙箱测试。两类项目都需要 `public/index.html` 和 `public/app.js`。`static` 在 `omw.json` 指定 `template: "static"`，仅打包 `public/`。需要构建的前端先把产物输出到该目录。`fullstack` 由 `runtime` 描述服务，通过 `server/api.mjs` 实现同源接口。模板包含 Dockerfile、`/ready` 和服务端 SDK。
3. 用户要求发布时，调用 `publish_app` 并传入工作区相对路径 `projectRoot`，可选 `releaseVersion`。首次省略 `appId`。更新时使用会话已引用或已发布的 `app.<slug>` 标识，须与 `omw.json` 的 `id` 匹配。送审时固定制品或源码快照，获批后静态包直接校验，全栈快照交给独立节点构建。首个版本、应用与会话引用一起登记。重复内容复用已有版本。上线时用 `inspect_app` 核对应用和版本，再用 `manage_app` 保存配置并按配置 ID 部署，最后检查线上版本和健康状态。计划模式只读，普通和自动审批模式需确认，完全访问按既有设置执行。
4. 外部服务不限产品类型。用运行期环境变量和客户端库连接缓存、队列、存储及 HTTP API。凭据在应用中心私密填写。通过部署页的“其他服务的主机和端口”或 `configure.egress` 指定独立 TCP 目标。省略 egress 沿用原授权，显式列表替换全部目标。使用 DATABASE_URL 时数据库在首位。保留平台网络策略和保留变量规则。TCP 路由由服务端 SDK 的 `endpoint(host, port)` 读取，也可用支持 SOCKS5h 的客户端。

本地设置 `DEV_SYSTEM_APPS=true` 后，启动器为工作区应用启用独立镜像仓库 `omw.local/workspace/apps`。独立安装需让 API 的 `SUB_APP_BUILDER_SOCKET` 指向私有 app-build 节点，在构建节点 `-repositories`、API `SUB_APP_IMAGE_REPOSITORIES` 和部署节点策略 repositories 中允许此仓库。构建与部署节点须能访问同一本地 Docker 镜像。工作区构建只接收受限快照，不需要把动态应用 ID 添加到宿主源码白名单。

## 在应用中心管理版本

手动新建可上传部署包，构建节点允许的应用还可连接 Git、Docker 镜像或本地源码。工作区项目首次发布时保存工作区 ID 和项目相对路径，源码仍保留在工作区。后续可在「版本发布」中检查来源更新、修改来源、仅构建或配置并部署。卸载应用会保留工作区文件。

「检查来源更新」只读。静态项目比较发布清单和公开文件的摘要，全栈项目比较交给构建节点的源码快照摘要。构建时重新核对已检查的摘要，内容变化需重新确认。仅构建会登记制品并保留现有线上部署。通过 Agent 登记的版本也会写入构建记录。

旧版静态项目沿用原工作区和目录。没有保存绑定的工作区版本按应用标识查找唯一匹配的 Agent 项目。存在多个匹配项或目录已移动时，使用「修改来源」选择工作区并填写包含 `omw.json` 的目录。不会执行旧项目保存的构建命令。

在「版本发布」查看来源，选择「配置新版本」。有待部署制品时可以直接进入配置。已配置的外部来源可检查更新或构建，手动上传使用 ZIP 或 tar.gz。所有来源共用版本计数、搜索、刷新、制品详情和配置入口。正式上线需要已配置网关。

主导航、侧栏排序和内嵌页面使用 `GET /api/sub-apps/navigation`。接口从「我的应用」读取当前生效且未停用的部署，只展示线上清单声明了 `navigation.path` 的页面。来源可以是工作区、手动上传、外部构建或市场安装。仅登记版本、未上线的应用不会出现。市场接口只负责市场条目，市场故障不影响打开自建页面。

## 子应用骨架

新容器项目可以复制[最小全栈示例](fullstack/README.md)。应用根目录提供 [omw.json](omw.schema.json) 和 Dockerfile。平台只约定构建入口和运行协议，前后端目录由开发者决定。

```sh
# 在工作台根目录执行，使用本机 Docker 和当前架构
pnpm app:build -out .secrets/hello contracts/application/fullstack
pnpm app:build:local hello contracts/application/fullstack
```

- `omw.json` 声明 `schemaVersion: 1`、稳定的 `id`、`name` 和 `runtime` 中的端口与就绪路径。可选字段有简介、图标、菜单、构建路径、运行变量、scopes 和 actions。纯服务可省略 `navigation`。变量值由部署者提供，`PORT` 和 `OMW_*` 留给平台。
- `build.dockerfile` 和 `build.context` 相对于项目根目录，默认值为 `Dockerfile` 和 `.`。Dockerfile 可放在上下文之外，但必须在应用目录内。普通 `COPY` 从上下文读取。平台拒绝越界路径和指向上下文之外的链接，过滤 `.env*`、私钥、`.git`、`node_modules` 等，再由 Docker 应用上下文根目录的 `.dockerignore`。开发者仍应排除备份和其他敏感文件。使用可信源码或专用隔离构建节点，构建阶段可联网下载依赖。
- [构建工具](../../apps/api/cmd/app-build/main.go) 从 Docker 读取镜像摘要，将运行时声明转换为 v1 清单并固定镜像。整站容器的 ZIP 仅含 `manifest.json`。仅当工程声明了 `scopes` 且镜像标记 `LABEL org.omw.actions="/app/actions.json"`，平台从未启动的容器读取该 JSON 数组并按操作协议校验，授权仍由部署者确认。
- 输出目录包含 `<id>.zip` 与 `<id>.json`。版本取 ZIP SHA-256 的前 16 位。系统应用重复构建时保留同目录下已有的安装编号，升级时请保留元数据。可用 `-registry registry.example.com/app` 指定镜像前缀。另加 `-package-url https://catalog.example.com/hello.zip` 会在输出目录生成单应用 `catalog.json`，请为此使用独立目录。包地址与目录须同源。命令只准备本机镜像和文件，外部分发需另行推送同一摘要的镜像并发布文件。

### 可选的操作权限

直接在现有 `omw.json` 顶层声明，构建工具自动生成 `manifest.json`。无需增加权限文件、代理配置或 Docker 标签。只提供浏览器页面和 API 的应用可以整个省略。以下为最小工程描述示例。

```json
{
  "schemaVersion": 1,
  "id": "board",
  "name": "看板",
  "runtime": { "port": 8080, "healthCheckPath": "/ready" },
  "scopes": [{ "name": "cards.read", "title": "查看卡片" }],
  "actions": [{
    "mode": "cards.list",
    "title": "列出卡片",
    "description": "列出当前看板中的卡片。",
    "requires": ["cards.read"],
    "effect": "read",
    "input": { "type": "object", "additionalProperties": false }
  }]
}
```

- 名称只在当前安装内有效。定义范围后，每个操作必须引用一个或多个有效范围，每个范围至少被引用一次。多项依赖需全部满足。无范围的应用保留浏览器访问能力，旧制品中的操作不参加授权或调用。内联操作必须声明范围。
- `title` 是操作名称，`description` 供 Agent 理解工具，范围的 `description` 可向用户解释授权。字段都由应用提供。镜像导出和内联操作只能选一种。
- 所有范围默认关闭。工作台只保存已授权的范围名称。操作的风险等级由应用声明，只有所需范围全部授权后才会进入可调用目录。浏览器 API 的业务权限仍由应用校验。
- 从旧版升级时，原先的逐操作设置归档。由于旧开关、调用方限制和风险覆盖无法安全地转换为单一范围授权，升级后需重新确认范围。
- 线上配置也是最新配置时，可调用 `PUT /api/sub-apps/{id}/permissions`，提交字符串 `deploymentId`、`baseId` 和完整的 `scopes` 数组，空数组表示全部撤销。写入独立配置版本并终止旧授权，不重启应用。环境、资源或出口的变更需重新发布。

## 直接交付 v1 发布包

静态应用可把 [template](template) 里的内容复制到应用根目录，修改 [manifest.json](template/manifest.json) 中的应用名称和组件声明。已有工程可以直接让构建流程生成同样的发布包。工作台只读取发布包和清单引用的镜像，源码目录、语言、框架和构建命令由开发者决定。

```text
<应用根目录>/
├── manifest.json       发布包根目录唯一必需的文件
├── public/             仅静态组件需要，名称由 components.web.root 指定
│   └── index.html      示例入口，由 components.web.entry 指定
└── …                   应用自行组织的源码和工具，留在仓库中
```

清单必填 `schemaVersion`、`name` 和 `components`。组件名 `web` 和 `api` 表示交付方式，不要求仓库中存在同名目录。按需声明菜单入口、变量、权限和操作。

| 应用形态 | 清单中的组件 | 发布包内容 |
|---|---|---|
| [静态页面](samples/static) | `web` | 清单和公开静态目录 |
| [纯服务](samples/api) 或 [整站容器](samples/ssr) | `api` | 仅清单，服务和随服务提供的页面放入镜像 |
| [静态页面与独立服务](samples/combined) | `web` 和 `api` | 清单和公开静态目录，服务通过镜像交付 |

在复制后的应用根目录运行以下命令即可打包原始模板。使用新的压缩包路径，避免旧文件留在包内。

```sh
zip -r ../my-app.zip manifest.json public/
```

如果已有静态产物目录，例如 `dist/site/`，将 `components.web.root` 改为 `dist/site`，打包时用该目录替换 `public/`。只打包清单和声明的公开文件，保留包内相对路径。容器示例中的镜像需要替换为已获批准的真实镜像。

Schema 用于编辑器和构建检查。[ParseManifest](../../apps/api/internal/domain/subapp/manifest.go) 是服务端和执行器的共同入口，还会校验重复键、路径归属、镜像引用、输入 Schema 和跨字段规则。

## 随平台交付的系统应用

系统应用的目录键从制品元数据读取。系统包、外部目录包和手动上传的包都不能包含 `.env` 或 `.env.*` 文件。服务镜像由应用构建者提供，构建时也须排除这些文件。清单只声明变量、类型、必填项和使用阶段。实际值由用户在部署前维护。

1. `GET /api/sub-apps/market` 返回系统应用。首次点击“配置部署”请求 `POST /api/sub-apps/market/{key}/prepare`，只登记制品并返回安装和版本编号。重复进入时相同摘要复用原版本。已安装的应用可在版本页点击“检查并登记”，登记新版本后仍需确认配置并发布。取消后保留制品，不保存输入或启动服务。
2. 在配置页手动填写或导入本机 `.env`，检查缺失项，核对资源和操作权限。“保存配置”只生成配置版本。“保存并发布”使用该配置创建部署，验证实际路由后显示菜单并持续监测。
3. `POST /api/sub-apps/market/{key}` 接受 `{"enabled":true}` 或 `{"enabled":false}`，用于已发布应用的启停。关闭保留安装、配置和业务数据。再次启用沿用已发布配置，不会自动发布新草稿。系统应用不提供卸载。

在 Mac 上使用 Docker Desktop 和现有开发库时，在根目录 `.env.local` 配置以下值。保留原有 PostgreSQL、Redis、工作区和登录设置。

```dotenv
DEV_SYSTEM_APPS=true
DEV_SYSTEM_APP_IDS=hello
SUB_APP_DOMAIN=apps.localhost:19091
WORKBENCH_ORIGIN=http://localhost:3000
COOKIE_SECURE=false
```

[本机启动器](../../scripts/system-apps.mjs) 准备网关、部署执行器、镜像仓库许可和待命的构建节点，重启时恢复已发布版本。工作台不拉取子应用源码，不在启动时构建或替换子应用镜像。应用数据源、账号、密钥和时区由应用声明、用户配置。

邮箱和资产与待办、记事本使用同一套系统应用登记流程。在相邻目录放置源码后，可将 `DEV_SYSTEM_APP_IDS` 设为 `todos,notes,mail,assets`，在工作台根目录分别构建。

```sh
pnpm app:build:local mail ../oh-my-workbench-mail
pnpm app:build:local assets ../oh-my-workbench-assets
```

两个应用分别使用专属 PostgreSQL 数据库、时区和独立的凭据密钥（`MAIL_ENCRYPTION_KEY`、`ASSETS_ENCRYPTION_KEY`）。可分别授权 `mail.activity` 和 `assets.activity` 提供工作台动态和通知。

以下为首次安装系统应用或手动交付离线包的步骤。已安装应用的日常升级见[从工作台手动构建和部署](#从工作台手动构建和部署)。

1. 在任意目录准备要构建的本地代码。需要远端变更时先自行同步，未提交的本地修改也会参与构建。在工作台根目录运行 `pnpm app:build:local <应用标识> "<源码目录>"`，命令行支持绝对路径或相对于当前目录的路径。含 `omw.json` 的工程使用平台构建器。旧工程需先自行准备 `dist/<key>.zip`、`dist/catalog.json` 和对应本地镜像。
2. 首次接入时先构建再启动 `pnpm dev`，从[系统应用市场](http://localhost:3000/apps)配置。升级已有应用无需重启。离线包构建完成后在「版本发布」点「导入系统包」。系统包未变时不会重复登记。
3. 在目标版本点「配置并发布」，核对环境变量、资源、数据库和权限后点「保存并发布」。仅构建、登记或保存配置都不切换当前部署。

本机系统制品保存在 `.secrets/dev/bundles`，节点策略在 `.secrets/dev/deployer/policy.json`。启动器保留已批准的仓库和节点目标。切换版本时保留旧镜像和对应授权以便回退。

正式交付使用只读 `SYSTEM_APP_ROOT`。每个系统应用提供 `<key>.zip` 和 `<key>.json`。ZIP 根目录的 manifest.json 声明页面、服务镜像及所需配置，镜像使用已预载的当前架构 `仓库@sha256:摘要`。JSON 只包含 `installation`（与执行器策略相同的正整数十进制字符串）、`version` 和 `sha256`（ZIP 的小写十六进制摘要）。平台与执行器分别校验仓库白名单。系统应用无需 `SUB_APP_CATALOG_URL`。

## 从工作台手动构建和部署

工作台启动、打开页面、保存来源或推送 Git 提交都不会触发子应用更新。首次升级工作台本身后，重新启动一次新版服务以加载迁移和构建节点。之后在「应用 → 目标应用 → 服务概览」或「版本发布」操作即可。

1. 在「部署来源」点「设置来源」，选择下表的一种来源。Git 和本地源码需要在构建目录提供 `omw.json` 与 Dockerfile，应用标识必须与当前安装一致。
2. 点「检查更新」查看目标版本。检查 Git 只查询分支，检查镜像只读取摘要，检查本地源码会计算过滤后的快照。随后在当前页操作会使用该提交或摘要。本地内容有变化时请重新检查。跳过检查则在执行任务时解析最新版本。
3. 点「仅构建」或「仅拉取」登记可部署版本，之后可另行配置发布。需要直接上线时，点「构建并部署」或「拉取并部署」并确认来源可信。新代码将能使用已授权的运行时密钥和资源。
4. 任务在后台运行，点击已开始的阶段可筛选日志，向上滚动会暂停跟随。可从「构建记录」回看最近 10 次任务，每个阶段最多保留最近 120 条事件。构建节点只报告可识别的 Docker 步骤、缓存和执行结果，省略命令参数和脚本原始输出。
5. 相同制品不会重复部署。运行声明不变且授权仍有效时沿用当前配置，候选实例通过健康检查后切换。首次发布、已停用或声明变化时，在目标版本点「配置并发布」。构建失败时原版本保持运行，发布失败时在「部署记录」查看恢复情况。

| 来源 | 设置 | 构建节点要求 |
| --- | --- | --- |
| Git 仓库 | HTTPS 克隆地址、分支和构建目录（仓库根目录填 `.`） | 默认允许 github.com 和 gitlab.com。自托管主机加入 `SUB_APP_GIT_HOSTS`，多个值用逗号分隔。私有仓库在节点配置只读 HTTPS 凭据，例如仅节点用户可读的 `~/.netrc`。地址中禁止嵌入令牌。仅支持普通 Git 检出，不递归拉取子模块。 |
| 本地源码 | 填写构建节点上包含 `omw.json` 的目录绝对路径。路径由你指定，目录名及其所在位置与应用标识无关。旧版本只保存了相对路径的来源需重新填写一次。 | 节点在保存时核对工程声明及应用标识，保存解析符号链接后的绝对路径。检查和构建时再次核对，快照包含未提交的改动。 |
| Docker 镜像 | 完整地址（含标签或摘要）、服务端口和健康检查路径 | 开发模式在 `DEV_SYSTEM_IMAGE_REPOSITORIES` 中列出完整仓库名，例如 `ghcr.io/owner/hello`，不带标签。私有仓库需在节点登录。按摘要拉取，沿用现有容器应用的声明。需要变更变量或权限时请走源码或完整制品发布。 |

本机由 `pnpm dev` 管理构建进程。构建节点的 `-local` 允许为已授权的应用选择节点账户能读取的源码目录。若需限制可读范围，改用 `-projects <允许的目录>`，节点会校验真实路径。两者都不配置时禁用本地源码，仍可使用 Git 和镜像。独立部署时，在与执行器共用 Docker 引擎的可信节点准备 Git、Docker CLI 和仅服务账户可访问的套接字目录，例如运行以下命令。

```sh
app-build -listen /run/omw/builder.sock -local \
  -apps hello -git-hosts github.com,gitlab.com \
  -repositories omw.local/system/hello,ghcr.io/owner/hello
```

API 配置 `SUB_APP_BUILDER_SOCKET=/run/omw/builder.sock` 和 `SUB_APP_BUILDER_APPS=hello`。同时在 API 的 `SUB_APP_IMAGE_REPOSITORIES` 与执行器策略中批准对应仓库，保留旧版本回退所需的仓库。构建节点仅接受私有 Unix 套接字请求。构建命令能执行来源中的 Dockerfile，请只接入可信项目。不要将 Docker 套接字、节点凭据或工作台环境文件交给子应用。

## 组件和页面入口

- 清单必填 schemaVersion、name、components。组件只允许 web 和 api，至少一个。web.root 相对包根，entry 相对 web.root。spaFallback 默认关闭，开启后只回退无扩展名的页面路径。api.image 提供带注册表、仓库和明确标签或 SHA-256 的 OCI 引用，端口和健康路径均必填。登记时解析平台镜像摘要，启动时只使用该摘要。
- navigation 缺省表示不请求菜单入口。path 是应用内以单斜杠开头的页面路径，不含域名、查询、片段、编码分隔符、反斜杠或点路径段。安装身份、域名和启停状态由平台管理。纯 API 与整站服务共用 api 组件。
- 只有 web 时所有公开路径由静态目录提供。只有 api 时所有公开路径交给 HTTP 服务。组合包将 /api 和其下路径交给服务，其余交给 web。服务 404 不回退到页面。/__omw 属于平台，/__actions 和健康检查路径及其子路径不允许浏览器访问。
- 外部目录由运营方配置可信来源，items 可为空。目录 id 唯一且跨版本稳定，summary 缺省为空，version 为展示版本，url 指向 HTTPS 压缩包，sha256 是包字节的十六进制摘要。下载前核对来源，下载后核对字节。发布身份另由规范化清单、静态摘要、镜像和平台共同计算。系统应用和目录应用共用市场入口，发布并授权后才提供操作。

## 配置与授权

未声明的列表视为空。清单中的 env 按 key 唯一，stage 必填。build 是公开配置，由静态页通过 /__omw/env.js 读取。编译进文件的值需重新构建。runtime 只能注入服务。required 和 secret 默认关闭，description 默认为空。DATABASE_URL 仅允许作为 runtime 密钥。PORT、OMW_* 由平台保留。

即使清单没有 env，也可在配置中新增自定义变量。变量名以大写字母开头，只能包含大写字母、数字和下划线，最长 64 位。清单和自定义变量合计最多 200 项。有服务的应用将自定义变量注入 runtime，可选择加密保存。纯静态应用的自定义变量是公开的 build 配置，不支持密钥。

手填和本地 .env 导入都使用同一份表单。导入上限 64 KiB，每行一项 KEY=value，允许 export、空行、注释、单引号与双引号，不做变量插值。多行值不支持。导入成功后可修改，确认保存前不上传。读取草稿和配置只能得到密钥是否存在。保存时通过 keep 明确沿用，留空清除可选值。每个值至多 8192 个字符。

- GET /api/sub-apps/{id}/releases/{releaseId}/draft 返回制品、最近配置、资源默认值与可选权限。
- POST /api/sub-apps/{id}/configs 接收字符串 releaseId、baseId 和 config。首次 baseId 为 "0"，之后传最近一次配置 ID。config.env 每项提供 key、value 和 keep，仅自定义变量可另传布尔值 secret，清单变量沿用声明的属性。config.resources 指定 memoryMiB、cpuMilli、idleMinutes，优先使用用户值，其次使用清单值，最终为 256 MiB、500 毫核和 0 分钟。0 分钟关闭空闲休眠。纯静态制品不分配容器资源。
- 旧包的 config.egress 只能从清单声明的固定目标中逐项选择。带 `deploymentEgress` 的服务从连接串获取数据库地址，保存在 config.egress 首位。config.scopes 仅接受当前版本声明的范围名称，不接受重复或未知项。新制品需要重新确认授权。相同制品的配置未变化时复用上一版本。
- 跨应用后台调用已暂停。旧制品的 `uses` 声明保留用于兼容，不参与授权。保存配置时省略 `config.uses`，提交非空列表会被拒绝。
- 400 表示包、声明或配置无效，401 表示缺少会话，404 表示应用或版本不存在，409 表示提交时基准版本已改变，413 表示包超限，503 表示依赖不可用。发生冲突时重新获取草稿后核对输入。保存配置不切换流量。

## 目录安装与发布

管理接口需要工作台登录会话。安装 ID、制品 ID、配置 ID 和部署 ID 在 JSON 中均使用十进制字符串。目录键只定位商品，同一目录键卸载重装后会分配新的安装 ID。

| 接口 | 行为 |
|---|---|
| GET /api/sub-apps/market | 查看系统应用和已安装的目录应用。外部目录不可用时仍可管理已安装应用 |
| GET /api/sub-apps/catalog | 读取 SUB_APP_CATALOG_URL。仅允许 HTTPS 同源包，拒绝重定向、重复键和系统应用保留键 |
| POST /api/sub-apps/catalog/{key}/install | 传入 `{"digest":"所选包的 SHA-256"}`。重新读取目录并校验摘要，重复安装同一包复用已登记的制品。更新只登记新制品 |
| POST /api/sub-apps/{id}/deployments | 传入 `{"configId":"配置 ID"}` 发布，或 `{"rollbackOf":"曾上线的部署 ID"}` 回退。回退还原对应的配置和授权，业务数据库恢复由应用负责 |
| GET /api/sub-apps/{id}/deployments | 查询部署结果。响应丢失后先查询历史，禁止自动重放发布或业务写请求 |
| POST /api/sub-apps/{id}/stop 或 start | 停用撤销入口和实例凭据，重新启用前复核原制品和路由 |
| POST /api/sub-apps/{id}/delete | 先停用并确认实例已移除，然后清理平台安装记录和制品。外部业务数据由应用管理 |
| GET /api/sub-apps/navigation | 仅返回已发布、已启用且声明页面的应用。打开链接绑定安装 ID |
| GET /api/sub-apps/{id}/events 或 health | 查看发布、启停、休眠、唤醒、健康变化等平台记录。应用容器标准输出不进入平台 |

单节点只运行一个工作台控制器。配置 `SUB_APP_DOMAIN`、`WORKBENCH_ORIGIN` 和通配 DNS，外层代理保留原始 Host。Nginx 将子域交给 Traefik 的 19091，精确匹配的域名转入工作台 11990 校验登录。容器请求再经私有入口 19093，由 ForwardAuth 请求 19090 校验一次性凭据。静态内容由工作台直接返回。开发模式仅将 19091 和 19093 映射到主机回环地址。

工作台从已验证的部署计划生成 `apps.yml`，在同一目录原子替换。Traefik 用 File Provider 只读挂载目录并监听变化，无需 Docker Socket。Compose 将 `SUB_APP_HOST_ROOT/traefik` 映射至 `/routes`，部署脚本为 UID 1001 准备目录。禁止将该目录挂给应用或公开 19090、19093、11992 和管理 API。

本地 `DEV_SYSTEM_APP_IDS` 控制可使用构建节点的应用及对应的 `omw.local/system/<key>` 镜像仓库，不触发构建。工作台从 `SYSTEM_APP_ROOT` 下同名 ZIP 与 JSON 制品对读取可安装应用。首次切换时本机启动器仅停止 omw-dev 下旧的 Envoy 服务。已有 Compose 部署需停止旧代理并把节点策略的 `gateway` 更新为新 Traefik 容器名，保留原有安装号和目标白名单。生产新增数据库端口时更新空格分隔的 `SUB_APP_TCP_PORTS`（默认 5432），重新创建 Traefik 后让工作台重新核验网络。开发启动器从节点策略推导端口。

动态服务切换时先阻止新请求，确认在途及排队请求归零，再停止旧实例。静态制品保持原入口直至替换。控制器验证 Traefik 加载的 HTTP 和 TCP 路由、路由版本、子域与上游响应后，在一笔事务中切换当前部署和历史状态。进程恢复时读取持久化部署意图与线上指针，重新核验执行器、路由与健康状态。无法证明清理完成时保持停写。仅无静态组件的服务支持空闲休眠。

## 操作协议

需要浏览器继续的 Agent 操作可返回 `{"status":"awaiting_user","href":"/?dialog=upload","label":"上传到资产库"}` 作为 result。工作台只接受当前应用的公开路径，并根据本次调用的安装编号生成打开链接。文件选择、凭据填写和权限确认在应用页面完成。

按 mode 唯一声明。input 为对象类型的 JSON Schema，title 必填，description 可省略。preload 默认关闭且只允许 read。maxResultBytes 默认 65536，上限 1048576。

### 可选的首页任务能力

目录应用可在操作上声明 `capability`。它描述工作台首页的调用协议，操作名和范围名仍由应用决定。授权后才会出现在市场接口的 `capabilities` 中。同一应用每种能力只能提供一次。多个目录应用同时提供任务能力时，首页暂停任务集成，避免混用不同来源的数据。

| 能力 | 风险 | 用途 |
| --- | --- | --- |
| `tasks.summary` | `read` | 首页任务统计与列表 |
| `tasks.activity` | `read` | 活动与提醒 |
| `tasks.create` | `write` | 用户主动创建任务 |
| `tasks.complete` | `write` | 用户切换完成状态 |

参数和结果遵循[首页请求](../../apps/web/src/features/workbench/model/tasks.ts)及[首页数据协议](../../apps/api/internal/service/workbench/task_projection.go)。其他应用无需声明此字段。

### Agent 调用

发布后只登记已满足全部范围授权的操作。纯服务也可在会话中引用。Agent 使用 `app.<slug>.<mode>` 作为操作标识，例如 `app.dayline-calendar.calendar.query`。会话绑定实际安装 ID，卸载重装后需重新引用。服务端收到的仍是清单中的 mode。计划模式只开放 read。上传按写入审批，敏感读不能降为可自动批准的写入。审批绑定本次启用期间的部署，停用、切换版本或回退后旧审批失效。Agent 消息最多传递 48 KiB 操作结果，写入成功但结果超过消息上限时仅返回完成标志和回执。

### 操作提供方

每个服务在启动时通过 `OMW_APP_ID` 和 `OMW_DEPLOYMENT_ID` 获得自身安装和部署编号，`OMW_IDENTITY_JWKS` 提供平台公钥集。无需开放网络出口。验证时固定签发者 `omw-gateway`，aud 必须包含本安装编号，dep 必须等于本部署编号。更换签名密钥后重新启动服务以刷新公钥。

### 浏览器二次验证

浏览器和 Go 服务可直接使用[二次验证 SDK](../../packages/verification/README.md)。前端通过 `@workbench/verification` 的 `verify` 接入，后端使用 `verification.NewFromEnv` 和 `verification.Challenges`。授权范围、有效期和数据解密由应用自行管理。

浏览器请求中的 `X-Omw-Identity` 使用 `via=browser`。验签后，应用可读取当前用户 `sub`、应用会话摘要 `sid` 和工作台来源 `workbench`。摘要不能用于登录，仍需按敏感信息处理。二次验证按需发起。

1. 应用后端生成 32 字节随机挑战，编码为 64 位十六进制字符串，将其绑定到当前用户、应用会话和本次操作，设置短时有效期。应用页面打开 `{workbench}/apps/verify#session=<sid>&challenge=<challenge>` 新窗口。参数只放在片段中。
2. 工作台通过 `POST /api/account/security/verify/{status,password,begin,finish}` 检查当前登录、会话归属和生效部署，显示服务端查得的应用域名。用户在工作台完成密码或通行密钥验证。工作台用 `postMessage({proof}, origin)` 仅向登记的应用来源返回证明。
3. 应用页面核对 `event.origin` 和 `event.source`，将证明提交给自己的后端。后端用平台公钥验证 Ed25519 签名、`iss=omw-gateway`、`via=verification`、`aud`、`dep`、`sub`、`sid`、`exp` 与 `jti`。证明有效期 30 秒。`jti` 必须等于仍有效的挑战，应用须在授权时原子地消费挑战，拒绝重放。

此证明只用于二次验证。普通浏览器请求和后台操作均须拒绝 `via=verification`。工作台密码和通行密钥断言始终留在工作台。

### 接收操作请求

工作区全栈模板的 `server/index.mjs` 将浏览器 API 与私有操作分开。浏览器处理器调用 `identity(request)` 校验登录身份。私有操作由模板验证签名、用途、应用、部署、时效、操作名和请求编号。项目在 `server/api.mjs` 导出 `async function action({ mode, input, requestId, userId, via })`，按已声明的模式校验参数和业务权限，以 `userId` 隔离数据，并将写入与请求去重放在同一事务内。直接返回可序列化结果，由模板包装回执。依赖外部存储时导出 `async function ready()` 核实可用性，失败时抛出异常，模板的 `/ready` 将返回 503。发布前使用隔离数据验证签名读写、拒绝无效身份以及写后查询。

平台通过 Traefik 发送 `POST /__actions/{mode}`，请求体含平台生成的 requestId 和符合 input 的对象。应用校验 `X-Omw-Identity` 的 Ed25519 签名、iss、aud、dep、exp、mode 和 jti。jti 必须与请求体 requestId 相同。via 为 agent 或 workbench 时 sub 是当前用户 ID。workbench 仅供已授权的工作台聚合读取及用户直接触发的写入。写入必须匹配用户操作时的安装与部署。拒绝浏览器身份，应用自行检查业务权限。

成功返回 HTTP 200、相同的 requestId 和 JSON result。平台不跟随重定向。写入方应在业务事务中按 requestId 去重。平台分派前持久化唯一请求记录，只记录身份、操作、契约、时间和结果状态。回执错配、超限或分派后断线均不能证明写入失败，平台不会再次分派同一请求。

## 部署策略与网关

本机启用系统应用功能时，`pnpm dev` 启动部署执行器和共享 Traefik。应用市场中开启一个 HTTP 服务只增加一个业务容器。每次部署单独分配一个内部网桥，其中只有共享 Traefik 和当前应用。节点按端口创建共享 TCP 入口。只有已授权的实例 IP 才有通往固定目标的路由，工作台不向用户暴露 Docker 网络配置。

平台通过私有 Unix 套接字向 `/v1/sandboxes` 发送最多 4 MiB 的 JSON 命令。应用服务、工作区、构建检查按 `application`、`workspace`、`build` 区分归属，共用创建、启动、检查、停止和回收逻辑。变更按所有者串行执行，每次都核对实例标识。纯静态内容沿用静态托管。应用更新先准备候选实例，排空旧版本后才允许候选写入。平台经 Traefik 验证真实子域和健康路径后开放菜单与已授权操作。应用实例不接收 Agent 命令。

### 工作区与构建环境

主导航「沙箱」提供四个入口。

- 「环境模板」可新建、复制、试运行、编辑和停用配置。试运行使用一次性的空目录，检查工具版本和工作目录写入能力。停用后才可删除。版本号用于防止并发覆盖，系统只保存最新版本。
- 点击「工具镜像」中的镜像名称查看内置环境。节点启动或注册镜像后，在后台按镜像 ID 预热清单，保存在部署执行器状态目录的 `image-packages/` 下。同一镜像的多个名称共用清单，重启后可复用。仅在清单缺失、损坏或扫描脚本变化时，节点才用断网临时容器扫描常用命令、Debian 或 Alpine 系统包、全局 npm 模块和 Python 依赖，不挂载工作区或共享工具。
- 在「工具镜像」页打开「高级配置」→「添加自定义镜像」，输入节点已有的可信镜像名称和标签，如 `node:22-alpine`。添加时固定本地镜像 ID，不拉取镜像。可填写最多 160 个字符的用途描述，也可在镜像卡片中补充、编辑或清空。描述可用于搜索和选择镜像，修改描述不会重新绑定标签。移除后，引用该镜像的沙箱下次启动时需要更换镜像，本地镜像会保留。Agent 和构建任务能够访问镜像内容，请勿使用含有凭据的镜像。
- 「工作区环境」可扫描、安装、复用、卸载工具，查看活动记录和来源会话。「沙箱设置」可选择环境模板、调整参数、启停工作区实例和查看常驻服务日志。选择模板后将参数复制到工作区。模板更新或停用不覆盖已保存的配置。普通变量明文保存，密钥请走应用的发布配置。
- 「运行实例」显示本节点工作区、临时构建和应用服务的实际资源上限。临时构建由任务回收，应用由发布流程管理。

节点提供三个工具镜像预设。开发时在项目根目录按需构建，启动开发服务时会识别本机已构建的预设。

| 本地镜像 | 用途 | 构建命令 |
| --- | --- | --- |
| `omw-sandbox:workspace` | 工作区默认镜像，包含开发版的全部工具，以及 LibreOffice、PDF、OCR 和文档处理依赖 | `docker build -f deploy/sandbox/Dockerfile --target workspace -t omw-sandbox:workspace .` |
| `omw-sandbox:latest` | 轻量版，基础命令与 mise，按需安装工具 | `docker build -f deploy/sandbox/Dockerfile -t omw-sandbox:latest .` |
| `omw-sandbox:toolchain` | 开发版，含 Git、Node.js 22、npm、OpenJDK 17、Python 3、pip、venv 和 Go 1.26.5 | `docker build -f deploy/sandbox/Dockerfile --target toolchain -t omw-sandbox:toolchain .` |

默认镜像由 `SANDBOX_IMAGE` 指定，开发服务和 Compose 默认使用工作区镜像。没有指定镜像的工作区和临时构建也使用此默认值。使用自定义默认镜像时，开发服务仅加载显式配置的镜像。发布流程同步构建并预加载对应版本的 `-sandbox-workspace`、`-sandbox` 和 `-sandbox-toolchain`，由 Compose 向执行器提供默认镜像和空格分隔的 `SANDBOX_PRESET_IMAGES`。如需提供额外只读预设，在执行器私有目录写入 `tools.json`，例如 `{"images":["node:22-alpine"]}`。开发目录为 `.secrets/dev/deployer`，Compose 容器内为 `/state`。执行器重新读取列表，无需重启。镜像须匹配节点 Linux 架构、无镜像声明卷、支持 UID/GID 1000、提供 `/bin/sh` 和 `sleep`，构建检查还需要 `tar`。节点覆盖镜像入口。旧工具镜像满足条件时也可使用。

轻量版镜像只提供 Debian 基础命令、下载和解压工具以及 mise。工作区不会在启动或扫描时下载运行时。在轻量版中需要 npm 时先安装 `node`，需要 pip 时先安装 `python`。Agent 会根据任务通过 `manage_sandbox_packages` 查询可用版本，复用或申请安装指定版本。首次下载需要联网。切换镜像 ID 会使用独立的工具卷，原镜像下的安装仍留在原卷中。

在线应用构建在精简镜像中首次执行 `node`、`npm` 或 `npx` 时通过 mise 获取 Node LTS，仅在本次构建中使用。需要固定版本时可选用指定版本的构建镜像。

从「工作区环境」选择工作区，点击「扫描环境」。要切换目录，打开路径菜单，填入已有的项目相对路径并点击「切换并扫描」。开发工具按版本显示，Linux、npm 和 Python 依赖分组展示。搜索会展开匹配分组。打开页面只读取上次快照。扫描、查询软件源和安装使用当前实例，未启动时按保存的环境创建临时沙箱，完成后回收。平台共享工具单独使用临时写入实例，不挂载项目。离线环境不能从外部软件源下载。

- 在「安装工具或包」里选「开发工具」（mise），填写工具名，打开版本框查询和筛选，或直接输入完整版本。Node.js 用 `node`、JDK 用 `java`、Python 用 `python`。推荐项以外也可输入工具名。需要支持 mise 和对应平台的镜像，旧镜像请先更新。工具存入同一节点、同一镜像 ID 的 Docker 卷。工作区默认版本优先于只读的平台共享版本和镜像内置版本。安装新版本后对后续命令生效，可在详情中重新选择默认版本。永久删除工作区时清理其专属卷，保留共享卷。
- 「Linux」使用 Debian 系镜像的 APT 源。例如选 `jq`，在版本框中选择含发行修订号的版本，确认后即可在工作区运行。首次查询会下载索引，缓存一小时。执行器以普通用户下载指定版本和依赖，解包到工作区专属卷，并为后续命令设置可执行文件和动态库路径。支持同名多版本切换。此方式不修改系统目录或 dpkg 数据库，不运行软件包安装脚本。需要这些步骤、系统服务或绝对路径资源的软件应预装到工具镜像。镜像自带的 Linux 包只读。将共享工具写入平台仍使用 mise。
- npm 按指定版本更新当前项目的依赖清单和锁文件，跳过生命周期脚本。pip 使用项目 `.venv`，缺少时创建。命令的工作目录决定使用哪个虚拟环境，已有虚拟环境不会自动切换 Python 版本。项目依赖保存在工作区文件中，不随工具镜像隔离。变更镜像或解释器后应重新检查兼容性。
- Agent 在可执行的会话中使用 `manage_sandbox_packages` 扫描、复用和安装。只读规划会话不提供该工具。Agent 可以使用共享工具，不能通过该接口更改共享工具或卸载包。「Agent 安装前始终确认」适用于当前工作区、当前镜像的新增受管安装。关闭时沿用对话审批。普通 Shell 命令仍按命令策略审批。在其他途径安装后重新扫描，能识别的内容标为「扫描发现」，无法推断安装人。扫描覆盖常用镜像命令、dpkg 已安装包、工作区 APT 软件、mise 工具、项目顶层 node_modules、Python 虚拟环境及常见系统和用户库目录。
- 变更工作区工具不会修改构建环境、其他工作区的专属工具或运行中的应用。构建所需工具仍须由构建镜像和项目依赖声明提供。

在 Agent 侧栏打开工作区菜单的「沙箱环境」，选择镜像、CPU、内存、网络和普通环境变量。保存后新实例采用新配置。原实例可继续运行，配置发生变化后要等原实例回收或勾选停止原实例，才能在该工作区发起新环境的任务。停止会中断现有任务。`run_command` 的 `env` 只覆盖本次进程，常驻服务重启时沿用。配置和服务记录会存盘，勿填入凭据。

需要交互时，Agent 在 `run_command` 中指定 `interactive: true`，等待返回 `jobId`，再用 `job` 的 `input` 操作发送包含换行的文本。`output` 操作按游标读取日志。普通进程区分 stdout 和 stderr。设置 `terminal: true` 会分配 PTY、合并输出且可能回显输入。输入会经过命令审批策略，可能记录在对话中，勿发送密码。服务重启会重新启动命令，不重放输入。

在启用了沙箱的开发节点上，可以为打包增加一次隔离检查。在仓库根目录运行以下命令，示例使用已获准且预加载的 Node 镜像。

```sh
pnpm app:build -out .secrets/hello \
  -deployer-socket "$PWD/.secrets/dev/deployer.sock" \
  -check-image node:22-alpine -check 'node --check service/server.mjs' \
  contracts/application/fullstack
```

若要同时设置资源、网络和普通变量，用 `-check-environment /path/to/check.json` 替换 `-check-image`。文件内容示例为 `{"image":"node:22-alpine","cpuMilli":500,"memoryMiB":256,"offline":true,"env":{"CI":"true"}}`。省略这两个参数时使用节点默认配置。`DEPLOYER_SOCKET` 也可提供套接字路径。

检查命令接收过滤后的构建上下文副本（tar 上限 512 MiB），只写临时文件系统。检查最多运行 600 秒，失败会停止打包。修改不会带入镜像，实际镜像仍由可信的 `app-build` 调用 Docker 构建。不指定 `-check` 时保持原打包流程。

### 正式部署

1. 使用 `deploy/docker/compose.yaml`。API 通过只读控制卷访问套接字。只有执行器挂载 Docker socket 和私有状态目录。将 `DEPLOYER_ROOT` 指向受信目录，预置当前 Linux 架构的镜像。Docker 需支持 isolated 网桥，应用从 10.231.0.0/16 中选择未占用的 /29 子网。
2. 在该目录提供只读管理的 `policy.json`。字段 `ingress` 是 Compose 的 app-ingress 完整网络 ID，`gateway` 是该网络上 Traefik 的容器名，`repositories` 是批准的 OCI 仓库列表。普通部署无需配置 `apps`，仅旧版固定出口或自定义别名需要按安装编号设置映射。
3. 系统应用包与凭据分别存放在只读系统目录与受控部署配置中。执行器通过 `OMW_HOME_HOST`、`SANDBOX_NETWORK` 和 `SANDBOX_IMAGE` 启用工具环境。Agent Runtime 经 API 本机代理和租约凭据访问私有 `/v1/executor`，工具容器无需运行守护进程或暴露控制端口。升级时同时更新 API 和执行器，先结束在途任务。历史任务日志不会从原容器挂载目录自动迁入执行器。
4. 停用时撤销访问、排空流量、移除入口与出口并回收实例及私网。应用数据库和工作区文件保留。出现未确认的资源创建或归属冲突，先对照私有记录与 Docker 完整 ID 检查现场，禁止仅凭名称、标签或 IP 删除。

### 数据库出口策略

启用 `deploymentEgress` 的服务在新建实例时获得 `OMW_EGRESS_GATEWAY` 和 `OMW_EGRESS_PROXY`。后者是含本次启动凭据的 `socks5h://` 地址，不能写入日志或传给前端。执行器按需填充未设置的 `HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY`。自定义 TCP 客户端应使用支持远端解析的 SOCKS5 拨号器，保留原域名做 TLS 验证。已授权的应用调用经 `omw.internal` 单独转发，使用独立令牌。

代理只支持 IPv4 TCP CONNECT。公网业务请求默认可用。内网默认拒绝，受信任的系统应用可通过保留路径 `HEAD /__omw/egress` 确认已保存的目标。网关仅在应用返回 204 且原样返回 `X-Omw-Egress-Target` 的主机和端口时放行。普通应用不能自行声明此能力。工作台控制端口、Docker 管理端口、回环、链路本地和子应用网段受限。旧版固定出口清单继续使用原授权。

部署页从 `DATABASE_URL` 提取单个 PostgreSQL 的主机和端口，端口默认 5432。只接受完整域名或 IPv4。禁止在查询参数覆盖目标。填写或导入连接串后直接核对部署，无需单独勾选数据库访问。沿用原密钥时复用对应目标，修改地址后同步更新目标，清空连接串时移除原目标。自定义连接格式需在环境变量区补充主机和端口。配置服务和执行器分别校验固定目标。

配置接口的 `config.egress` 最多接受 50 项（含数据库）。编辑同一版本的配置会保留已有的其他服务授权。保存配置不会启动连接。发布时执行器解析域名，按本次实例固定 IPv4。恢复同一实例时沿用原地址，新建实例时重新解析。不能回滚到包含已撤销授权的旧部署，可重新核对配置后发布。

PostgreSQL URL 由平台自动映射到网关的 5432 端口，目标端口可自定义。应用若需直接连接其他服务，应读取 `OMW_EGRESS_ROUTES`，其 JSON 对象将 `主机:端口` 映射为网关监听端口。拨号时使用 `OMW_EGRESS_GATEWAY` 和对应端口，HTTP Host 和 TLS 仍使用原始域名。邮箱和资产已经支持这套映射。对于同一实例的同端口目标，网关用独立的私有端口区分，容器不获得其他目标的访问权限。

升级时同时更新 API、执行器和 Traefik 启动脚本。网关内部预留 21000–21049，连接由每个实例的源地址和发布路由共同控制。未对宿主机发布这些端口。

以下是可选的节点策略 `apps` 映射示例，适用于内部别名或旧版固定清单。用实际安装编号替换 `123`。

```json
{
  "apps": {
    "123": {
      "targets": {
        "192.168.1.100:5432": "192.168.1.100:5432",
        "db.example.com:5432": "192.168.1.101:5432"
      }
    }
  }
}
```

- 已有映射优先于 DNS。左侧是部署目标，右侧是固定的 IPv4 和相同端口。使用 IP 时两边必须一致。未设置映射的部署目标由节点直接解析。
- 使用 Docker 私网时，在 `targets` 同级填写 `network` 的完整 ID。Traefik 和目标需在该内部网络，目标必须为实际成员。旧版固定清单出口仍要求此模式。
- 应用只接入自己的隔离网桥。域名指向该网桥的 Traefik 地址。对于使用字面 IP 的 PostgreSQL URL，平台将运行时主机改写为 `database.omw.internal`，用 `OMW_DATABASE_HOST` 传递原始 IP，客户端做 TLS 身份校验时需使用原始 IP。自定义连接格式由应用自行使用已授权域名或该网关别名。生产环境建议使用域名与 `sslmode=verify-full`。
