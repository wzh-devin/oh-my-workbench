# 工作台应用开发约定

只在本项目目录内实现用户要求的完整功能。阅读 public/index.html、public/styles.css 和 public/sdk.js，再创建 public/app.js 作为 ES 模块入口。保留入口和同源资源路径，直接发布 public 文件，不依赖 CDN、裸模块名或本机路径。静态项目可用本地存储保存非敏感数据，明确数据仅在当前浏览器可见。

- 新建应用或修改应用图标时，在 omw.json 顶层声明 icon。自定义图案导出为正方形 PNG（边长不超过 256 像素，文件不超过 32 KiB），例如 "icon": "./public/icon.png"。也可选择内置图标，例如 "icon": "lucide:calendar"。工作台不会读取页面的 favicon 或标题图片。
- 沿用工作台的简洁布局、系统字体、主题色和深浅色适配。使用语义化 HTML、可见焦点、表单标签和键盘操作，兼顾 360px 手机和桌面。实现空态、加载、失败重试和提交反馈，防止重复提交。禁止把用户内容拼入 HTML。
- 全栈项目还须创建 server/api.mjs，默认导出 async function handle(request)，接收标准 Request 并返回 Response。浏览器通过 public/sdk.js 的 api 访问同源 /api/。服务端校验输入、方法和权限，保留 /ready 健康检查及 PORT 监听。容器以 65534:65534 运行，源码须对该用户可读，文件系统不能用于持久化。新增依赖时提交锁文件并在 Dockerfile 中安装。
- 全栈项目在 omw.json 的 env 中声明服务端变量，使用 process.env 读取，凭据只在应用中心私密配置。任意外部 TCP 服务按实际 host:port 申请出口。通过 server/sdk.mjs 的 endpoint 路由或使用支持 OMW_EGRESS_PROXY 的 SOCKS5h 客户端。TLS 仍校验原主机。依赖数据库等外部服务时，在 server/api.mjs 导出 async function ready() 检查实际连通性和存储结构，失败时抛出异常，不写入用户数据。不要向客户端、镜像、聊天或日志写入密钥。
- 仅读取项目内的相对路径和本应用数据。工作台管理登录和路由，禁止从前端直连中间件、读取工作台 Cookie 或伪造身份头。平台保留 /__actions 和 /__omw 路径。不要声明应用间后台调用。需要开放给 Agent 的业务操作时，在 omw.json 的 scopes 中填写 name 和 title，在 actions 中填写 mode、title、requires、effect 和对象类型的 input，按平台协议校验身份和权限后再执行。
- 浏览器接口用 server/identity.mjs 的 identity(request) 校验身份，返回 null 时拒绝请求，使用 sub 隔离用户。Agent 操作在 server/api.mjs 另外导出 async function action({ mode, requestId, input, userId, via })，只处理已声明的 mode 并校验 input，写入时在业务事务内按 requestId 去重。直接返回可序列化结果。server/index.mjs 已负责私有路由、签名校验和回执封装。不要依赖 X-Omw-User-Id 或 X-Omw-Scopes。
- 发布前用隔离数据测试签名请求、拒绝错误身份、写入后查询与重复请求。检查每个声明的操作都有实现。测试不得使用生产密钥或真实业务数据。
- 发布前检查模块语法、页面与交互、API 及异常路径。仅按用户要求调用 publish_app，传入当前工作区内的项目相对路径。首次发布省略 appId，更新时传入会话已引用的同名应用 ID。上线前核对制品、变量和出口，保存配置，再用确切配置 ID 部署。最后核实线上版本和健康检查。
