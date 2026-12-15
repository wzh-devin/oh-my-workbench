# 更新日志

记录个人工作台每个版本中值得关注的变化，最新版本在前。未发布内容归入 `Unreleased`，发布前更新版本号和日期。

## [Unreleased](https://github.com/wzh-devin/oh-my-workbench/compare/v1.4.1...HEAD)

## [v1.4.1](https://github.com/wzh-devin/oh-my-workbench/compare/v1.4.0...v1.4.1) - 2026-12-15

### Bug Fixes

- **网络代理：** 修复加入插件市场代理后，设置页仍按 5 项校验、导致代理配置无法加载的问题。

### Features

- **仪表盘：** 顶部新增分时问候和常用模块快捷入口。统计卡片展示待办完成度、近 7 天邮件走势和各类文件占比，活动图表支持切换柱状图与趋势图并查看峰值。
- **仪表盘：** 在「今日焦点」中可直接添加和完成待办，在「连接健康」中可逐个或批量重试连接。最近记录中的文件支持缩略图、悬停放大预览和文件类型图标。

## [v1.4.0](https://github.com/wzh-devin/oh-my-workbench/compare/v1.3.0...v1.4.0) - 2026-12-15

### Features

- **插件市场：** 管理员可从 GitHub 添加插件市场，或直接预览并安装仓库、子目录、ZIP 包中的技能和远程 MCP 服务。支持 OMW、Claude 和 Codex 插件格式，也可通过 MCP 配置或服务地址接入。
- **插件市场：** 安装前可预览组件和检查结果，安装后可单独启停组件、检查更新或回滚到上一版本。
- **智能助手：** 输入 `@` 可引用技能和 MCP 服务，后续对话会保留引用。助手也能按需加载技能、查找并调用已授权工具。消息会标明工具所属的技能或服务，用量面板分别显示两者占用的上下文。
- **智能助手：** 技能脚本可按审批设置在工作区沙箱中运行。沙箱预装 LibreOffice、pandoc、PDF 和 OCR 工具、中文字体及常用 Python 和 Node.js 文档处理库。
- **智能助手：** 会话列表滚动到底部时自动加载更早的会话。
- **执行轨迹：** 在会话顶部切换「对话」「轨迹」和「拓扑」，查看每轮执行的模型调用、工具审批、计划进度、上下文压缩与重试。可按轮次、状态、类型和工具筛选步骤，在拓扑图中全屏查看、拖动节点或重置布局。
- **执行轨迹：** 步骤详情展示模型参数、生成速率、缓存用量、预估成本、压缩前后的 token 数，以及工具审批和执行各自的耗时。停止对话、执行失败或服务重启后，未完成的步骤会标明取消、失败或中断。
- **执行轨迹：** 可为每次执行标记是否有帮助、打 1–5 分并添加备注。看板按会话汇总成本、错误、告警与反馈，支持筛选有告警或没帮助的执行，以及设置单次和每日成本告警阈值。
- **界面：** 插件、模型设置、待办、邮件、智能体和工作流等右侧悬浮面板的默认宽度统一为 680px。

### Bug Fixes

- **部署：** 首次迁移前会先拉取镜像并完成预检，避免下载或预检失败导致旧服务停机。尚未创建工作区的实例也能从空卷升级。

### Security

- **插件市场：** 远程 MCP 服务的访问令牌加密保存，仅发送给对应服务。测试连接后可逐个授权工具直接调用或每次确认，工具定义变化后原授权自动失效。
- **插件市场：** 插件流量可单独设置代理，默认禁止访问内网。可通过 `PLUGIN_ALLOWED_NETWORKS` 放行指定网段，通过 `PLUGIN_CA_FILE` 配置额外信任的证书。

### BREAKING CHANGES

- **部署：** 工作区和任务数据迁入 `OMW_HOME` 下的 `workspaces/` 和 `state/jobs/`。首次升级时，`deploy.sh` 会复制旧卷数据、保留原卷并生成独立的 `AGENT_HOME_TOKEN`。本地开发需在 `.env.local` 中用 `OMW_HOME` 替换 `WORKSPACES_ROOT`，将原工作区移入 `OMW_HOME/workspaces/`，并设置与 `WORKSPACE_STORAGE_TOKEN` 不同的 `AGENT_HOME_TOKEN`。若 Docker 宿主机路径不同，请用 `OMW_HOME_HOST` 替换 `WORKSPACES_HOST_ROOT`。

## [v1.3.0](https://github.com/wzh-devin/oh-my-workbench/compare/v1.2.0...v1.3.0) - 2026-12-14

### Features

- **智能助手：** 用 @ 或快捷入口引用待办、邮箱、记事本或资产后，追问时可沿用已引用的应用和待上传附件。支持文件选择、批量删除与恢复，用量面板分开展示上下文占用和缓存命中。
- **待办清单：** 新增交互式甘特图，可拖动任务调整日期、平移时间轴、调整或收起任务栏。图中标出今天、周末和汇总进度。快速录入时可设置优先级和截止日期，列表内可直接调整优先级和查看步骤进度。
- **筛选规则：** 新增条件和分组后可以直接编辑，调整了列宽，操作按钮增加文字标签。
- **记事本：** 新增整页 Markdown 编辑器，可切换文档、源码、分栏和预览模式，输入 `/` 打开块与模板菜单。粘贴或拖入图片和文件时，可自动转存到指定的本地目录或 S3、MinIO 存储桶。
- **记事本：** 笔记本加锁后，笔记自动继承锁。读取或解锁前需验证登录密码或通行密钥。删除加锁笔记本后，保留的笔记仍处于加锁状态。
- **资产：** 存储、文件夹和文件均可加锁。加锁内容隐藏缩略图，打开或下载时需验证登录密码或通行密钥。验证有效期为 5 分钟，离开资产页立即失效。子目录和文件继承上级的锁，移出或复制出加锁目录后仍保持加锁。
- **资产传输：** 拖入文件到具体目录即可上传。右下角的传输面板可收起，显示总进度、速率和剩余时间，优先列出失败和待确认任务，支持全部暂停、继续和逐条移除已结束记录。

### Performance Improvements

- **智能助手：** 引用应用后可直接执行常用查询。资产概览一次返回存储、目录和根目录内容，列表每页 50 条并精简返回字段，减少查询所需的调用和上下文占用。
- **智能助手：** 长对话按用量分级压缩，超过压缩窗口的 60% 时省略较早的工具输出，超过 75% 时把较早对话整理为摘要保存在会话中。压缩窗口上限为 40 万 token，用量面板按该窗口显示占用。模型报告超出上下文限制时，自动压缩后重试一次。

### Bug Fixes

- **智能助手：** 带附件请求上传到资产时，提前加载上传参数，修复首次调用因参数尚未加载而失败、重试后才成功的问题。
- **智能助手：** 上传后返回已校验的文件信息和重命名原因，减少重复查询。工具结果区分上传成功、后续操作失败和已纠正的调用。
- **智能助手：** 未引用应用时不再尝试加载应用。应用操作失败时显示具体原因，包括未引用应用、参数不符、操作尚未加载、应用拒绝和操作已取消。
- **智能助手：** 修复未配置上下文窗口时按 32K 提前裁剪历史和每次回复被限制在 1024 token 的问题。可在服务商和模型设置中调整上下文窗口和最大输出，模型留空时沿用服务商默认值。DeepSeek、OpenAI、Anthropic 和 Gemini 预填可修改的默认值。两处均未设置窗口时，用量面板显示占用未知。

### Continuous Integration

- **部署：** 生产服务器无法从镜像仓库拉取镜像时，可手动触发发布工作流，通过 SSH 传输并部署最近发布的版本。

## [v1.2.0](https://github.com/wzh-devin/oh-my-workbench/compare/v1.1.3...v1.2.0) - 2026-12-09

### Features

- **Agent 工作区：** 新增流式聊天、会话归档、对话导航和多标签文件预览。可在消息中加入图片与 Office 文档，也可从回复中打开对应的工作区文件。
- **Agent 设置：** 可管理模型供应商、验证连接与模型能力、浏览模型目录、设置默认模型，以及使用设备授权连接 Codex。
- **Agent 工具：** 支持在工作区内搜索、分段读文件、查看图片、应用补丁、批量删除和执行命令。可审批工具操作、查看命令输出，以及暂停、重启或终止后台服务并查看日志。
- **工作台：** 活动记录支持按日期范围筛选，调整了记录间距。
- **Agent 聊天：** 回复操作行和输入区新增用量入口，可查看上下文占用比例、总消耗、输入输出 token 与缓存命中率；回复弹层同时列出本次回复与当前会话累计，输入区弹层列出全部会话累计及按模型拆分；切换模型后上下文占用按新模型的窗口估算。单次回复的用量改为统计全部模型请求，而不只是最后一次。
- **Agent 聊天：** 后续轮次能看到此前的工具调用（名称、参数、输出摘录）及被停止或中断的轮次；历史按模型上下文窗口自动裁剪，先省略较早轮次的工具输出，再省略最早的对话，输入本身超出窗口时明确提示。
- **Agent 聊天：** 执行改由进程内调度器统一管理，`AGENT_RUN_CONCURRENCY`（默认 4）限制同时执行的 Run，超出部分排队；排队中的 Run 可直接停止，执行刚开始时的停止请求也不再丢失。

### Bug Fixes

- **Agent 聊天：** 服务启动时把上次进程遗留的执行统一标记为已中断，不再等打开会话才收敛；停服时先中断执行中的 Run 并写回终态再退出。

### Build System

- **部署：** 生产镜像内置 Agent Runtime，同版本发布工作区文件服务和沙箱镜像。部署会检查 Agent Runtime、文件服务和沙箱代理的连通性。

## [v1.1.3](https://github.com/wzh-devin/oh-my-workbench/compare/v1.1.2...v1.1.3) - 2026-11-10

### Code Refactoring

- **记事本：** 移除已完成的旧密钥导入命令及部署文件兼容逻辑，统一使用数据库中的密钥进行初始化、校验和读写。([31dab41](https://github.com/wzh-devin/oh-my-workbench/commit/31dab41d0641bedeb77a630709ed8ff855f5374e))

## [v1.1.2](https://github.com/wzh-devin/oh-my-workbench/compare/v1.1.1...v1.1.2) - 2026-11-09

### Code Refactoring

- **后端：** 按 router、service、repository 和 domain 集中职责，表结构与查询按表维护，统一 Request/Response 命名，并将通用 S3 服务独立维护，保留现有 HTTP 接口与数据格式。 ([f0fc64c](https://github.com/wzh-devin/oh-my-workbench/commit/f0fc64c3eb6492d234608339972360adc5d84c70))

### Bug Fixes

- **记事本：** 加密密钥统一存入系统设置表，空库首次启动自动初始化，重启和多实例复用；已有正文与历史版本使用原密钥迁入，不再依赖项目目录中的密钥文件。 ([f0fc64c](https://github.com/wzh-devin/oh-my-workbench/commit/f0fc64c3eb6492d234608339972360adc5d84c70))
- **部署：** 升级时在切换服务前迁移并验证原密钥，新版本健康后清理旧文件；迁移或预检失败保留旧服务，并修正发布镜像标签渲染。 ([f0fc64c](https://github.com/wzh-devin/oh-my-workbench/commit/f0fc64c3eb6492d234608339972360adc5d84c70))

### BREAKING CHANGES

- **记事本升级：** 停用独立密钥初始化脚本和 `notes-key-init` 命令；发布脚本自动迁移旧容器中的原密钥，源码或手动镜像升级需先通过 `notes-key-import` 标准输入导入原 keyring。 ([f0fc64c](https://github.com/wzh-devin/oh-my-workbench/commit/f0fc64c3eb6492d234608339972360adc5d84c70))

## [v1.1.1](https://github.com/wzh-devin/oh-my-workbench/compare/v1.1.0...v1.1.1) - 2026-11-03

### Bug Fixes

- **记事本部署：** 首次部署自动初始化独立密钥，修复上线后笔记本及笔记列表返回 503；已有密钥始终保留，有正文或历史却丢失密钥时禁止重新生成。

### Build System

- **发布检查：** 替换容器前检查密钥格式、历史密钥引用与应用读取权限；健康检查覆盖记事本就绪状态，避免服务可访问但记事本不可用。

## [v1.1.0](https://github.com/wzh-devin/oh-my-workbench/compare/v1.0.2...v1.1.0) - 2026-11-03

### Features

- **记事本：** 新增 Markdown 笔记、日记与凭证模板、笔记本、标签、收藏、自动保存、历史版本恢复和回收站。
- **记事本编辑：** 源码与实时预览同时显示，宽屏左右分栏可拖动调宽，窄屏上下排列；格式工具栏支持选区操作与撤销，代码块支持深浅色高亮，大图缩略并可点击查看原图。
- **记事本视图：** 固定保留全部笔记与回收站，自定义视图支持图标、嵌套筛选规则和排序，并至少保留一个视图。
- **笔记加锁：** 列表显示元数据，验证成功后才打开详情；每次刷新或重新打开分别验证，当前编辑中的自动保存沿用授权；支持密码与平台通行密钥，绑定和移除位于账号安全设置。

### Bug Fixes

- **记事本：** 保留编辑光标、中文组词、撤销历史和预览滚动位置，修复快速后退未收起详情与保存失败时的草稿保护。
- **记事本界面：** 压缩标题和属性栏，修正笔记本下拉定位、标签提示滚动条和菜单图标对齐；加锁状态直接在顶栏编辑，移除重复属性弹窗与立即锁定菜单。
- **设置：** 统一 React 运行时依赖，修复开发缓存导致设置页 Hook 报错或空白。

### Security

- **记事本：** 正文与历史版本使用独立密钥加密；解锁授权绑定登录会话和当前编辑上下文；笔记请求、响应、搜索内容与相关 SQL 参数不落日志。

### Build System

- **部署：** 支持通过独立目录只读挂载记事本密钥；首次启用需初始化密钥并与数据库分开备份，部署说明见 README。

## [v1.0.2](https://github.com/wzh-devin/oh-my-workbench/compare/v1.0.1...v1.0.2) - 2026-11-03

### Features

- **工作台：** 用户菜单提供更新日志入口，可查看当前安装版本与历史更新。
- **工作台：** 更新个人工作台 W 标识，统一侧栏、手机顶栏与浏览器图标。
- **工作台：** 页面标题统一为个人工作台。

### Documentation

- **文档：** 重新整理 README 页头与中文导航，并提供发布日志模板。

### Continuous Integration

- **部署：** 发布说明与应用内日志共用 CHANGELOG，发布时自动同步到 GitHub Release。

### Bug Fixes

- **资产：** 统一目标目录和目标存储选择器的高度，新建、移动、复制和上传入口保持一致。
- **界面：** 统一页面、弹窗、抽屉与表格滚动条的主题颜色，移除灰色轨道，并补齐滚动条与内容的间距。

## [v1.0.1](https://github.com/wzh-devin/oh-my-workbench/compare/v1.0.0...v1.0.1) - 2026-11-03

### Features

- **资产：** 私有文件支持签名链接预览和下载，图片可复用浏览器缓存。([9ac516d](https://github.com/wzh-devin/oh-my-workbench/commit/9ac516da2a1bc919ae9c721d4367dd8a7a30b23e))
- **资产：** 文件预览支持配置公开访问端点，以及路径和虚拟主机寻址。([9ac516d](https://github.com/wzh-devin/oh-my-workbench/commit/9ac516da2a1bc919ae9c721d4367dd8a7a30b23e))

### Performance Improvements

- **数据加载：** 待办、邮箱与资产按需读取列表、配置、详情和统计，减少重复加载。([9ac516d](https://github.com/wzh-devin/oh-my-workbench/commit/9ac516da2a1bc919ae9c721d4367dd8a7a30b23e))

### Code Refactoring

- **筛选：** 统一分页接口与复杂筛选请求，保留组合规则的分组和嵌套语义。([9ac516d](https://github.com/wzh-devin/oh-my-workbench/commit/9ac516da2a1bc919ae9c721d4367dd8a7a30b23e))

## [v1.0.0](https://github.com/wzh-devin/oh-my-workbench/tree/v1.0.0) - 2026-11-02

### Features

- **工作台：** 集中展示待办、邮箱、资产与资源关系，提供统一的分类导航。([c88e14a](https://github.com/wzh-devin/oh-my-workbench/commit/c88e14a4d06e3511b1deaad1c57352cc77439186))
- **待办：** 提供待办清单、每日计划、优先级、标签、步骤和自定义规则视图。([a5b141b](https://github.com/wzh-devin/oh-my-workbench/commit/a5b141b9fb0da7e62de7ce3a976d054193e11317))
- **邮箱：** 接入 QQ 和 Gmail 邮箱，支持阅读、搜索、星标、归档与来信通知。([a2c1e64](https://github.com/wzh-devin/oh-my-workbench/commit/a2c1e643ad533732d1e4c40e060e87fb3441d32e))
- **资产：** 接入兼容 S3 的对象存储，支持目录管理、分片上传、续传、移动、复制、回收站与文件预览。([7a66fe7](https://github.com/wzh-devin/oh-my-workbench/commit/7a66fe7b14e714cd5fb1663a39e6cef47974d4ac))
- **设置：** 提供管理员初始化、密码登录、个人设置与按服务配置网络代理。([5b54a65](https://github.com/wzh-devin/oh-my-workbench/commit/5b54a65b62bc88c9c275020a440ec565aa3333f8))
- **部署：** 支持 Docker 自托管，内置文件预览与缩略图服务，按版本标签构建镜像。([46d41ce](https://github.com/wzh-devin/oh-my-workbench/commit/46d41ceb6aacc80eac9be1238adb671808bc175f))
- **日志：** 后端请求、响应、SQL 与业务错误写入 JSON 文件，通过请求编号关联；敏感信息脱敏，文件自动轮转，崩溃堆栈单独保存。([971f603](https://github.com/wzh-devin/oh-my-workbench/commit/971f603fcfe9025e0148d5ea6fbb3f9411994e7e))

### Continuous Integration

- **部署：** 通过 GitHub Actions 发布双架构镜像，并经 SSH 部署和检查服务健康状态。([7035bf1](https://github.com/wzh-devin/oh-my-workbench/commit/7035bf1ceb0c9afc3bf1cc0bc16d4f9c4a9ac7e3))

### Build System

- **日志：** 应用与缩略图服务保留持久日志卷，支持宿主机日志目录，并限制 Docker 标准输出日志大小。([971f603](https://github.com/wzh-devin/oh-my-workbench/commit/971f603fcfe9025e0148d5ea6fbb3f9411994e7e))

### Bug Fixes

- **部署：** 支持服务器 `.env` 配置文件和 Docker Compose 网络覆盖文件。([410b6ce](https://github.com/wzh-devin/oh-my-workbench/commit/410b6cebb308986050d06d2c02672973f7c6d733))
- **部署：** 部署执行器先连接 NetBird，再访问内网 SSH 服务。([2b68981](https://github.com/wzh-devin/oh-my-workbench/commit/2b68981db07f44bb62b2cd8894fad6a99a3dc58e))
- **部署：** 补充发布部署的 NetBird 启动诊断，便于定位内网连接失败。([fcf5f0f](https://github.com/wzh-devin/oh-my-workbench/commit/fcf5f0fa97462eb8b6002f3609de05fe76cd39b3))
