# Agent Runtime 框架

本地开发时，模块进度与下一步统一见根目录 [模型配置模块任务书](../../MODEL_CONFIGURATION_PLAN.md)。 任务书仅本地保留、不提交，其他检出环境可能没有该文件。

已搭建模型配置的 gRPC 通信与服务商测试策略框架。`src/models/service.ts` 中的 ModelService 直接承载 listModels、testProvider、testModel 的业务流程；`src/models/protocols` 中的协议适配器处理各 API 的请求与响应格式。用户已实现 testProvider 及五协议连接检查，并通过实际源码本地 HTTP 与跨进程 RPC 验证；listModels/testModel 仍保留 NotImplementedError，Go TestProvider 业务入口仍待实现。Health 只表示进程和 RPC 正常，不表示模型可用。

## 开发

根目录安装依赖后分别执行：

```sh
pnpm dev:agent-runtime
pnpm dev:api
```

`pnpm dev` 会通过工作区启动 Web、Go API 和 Node Runtime。API 正常启动仍会执行原有 Goose 迁移，使用前确认连接开发数据库。

当前是 macOS/Linux 的本机开发骨架。两端默认使用 `/tmp/oh-my-workbench-<uid>/runtime.sock`，Node 目录权限要求 0700，socket 随 umask 限制为当前用户可用。可给两端设置同一个绝对路径 `AGENT_RUNTIME_SOCKET`，父目录仍须属于当前用户且不可被其他用户访问。不要把 socket 放在公用可写目录直接使用，也不要绕过 Go 从浏览器调用 Runtime。

SIGINT/SIGTERM 触发优雅关闭，5 秒后强制关闭剩余 RPC。崩溃遗留 socket 时启动会拒绝覆盖；确认旧进程停止后再清理该 socket。

部署镜像目前仍运行原有应用，没有加入 Node Runtime；跨容器或远程运行需单独设计受控通信与部署，不把本机 socket 直接改成公开 TCP。

## 契约与生成

单一传输契约：根目录 `contracts/agent-runtime/v1/runtime.proto`。Go 生成客户端，Node 动态加载 proto 并使用生成的 TS 类型；配置使用 bytes 保留原始 JSON，ID 使用 string。

修改 proto 后在根目录运行：

```sh
pnpm generate:grpc
pnpm --filter @workbench/agent-runtime typecheck
```

生成需要本机 protoc 与 Go。Go 生成器版本由 apps/api/go.mod 的 tool 依赖锁定，Node 生成器由 pnpm-lock.yaml 锁定；生成物一并保存，无需用户手写 RPC 桩。不要直接编辑两个 gen 目录。

代码生成不启动服务。Node 可直接运行 TypeScript，无需额外 tsx 或编译步骤。

## 业务与框架的边界

- `src/rpc/server.ts`：消息映射、受限消息大小、取消/deadline → AbortSignal、错误脱敏、关闭生命周期。
- `src/models/service.ts`：业务服务层，直接实现各接口的业务流程；testProvider 在这里解析连接配置、选择策略、控制测试时限、调用适配器并整理结果。
- `src/models/types.ts`：业务输入输出类型；业务函数不依赖 gRPC 类型。
- `src/models/connection.ts`：解析并检查连接快照，提供 ProviderConnection；原 validObject 已移到这里复用。
- `src/models/errors.ts`：模型测试的固定错误码和公开文案；toTestFailure 将通用 HttpError 转换为模型业务错误，未知错误返回 undefined，由调用方继续抛出。
- `src/shared/http.ts`：Runtime 公共 HTTP 工具，不依赖 models 或其他业务模块；使用 Axios 的 Node HTTP 适配器完成 GET、解压和有界缓冲；统一配置禁止重定向、解压后 1 MiB 上限、直连配置地址。严格 UTF-8/JSON 校验，返回通用 HttpError（code 与可选 HTTP status），不解释业务含义；调用方负责总时限并传入 signal。
- `src/models/protocols/types.ts`、`registry.ts`：ProtocolAdapter 描述协议实现，getProtocolAdapter 按协议标识选择；多个供应商可复用同一协议，注册不表示已经实现。
- `src/models/protocols/shared.ts`：不修改原配置的 URL/认证头构造与目录结构检查工具；业务适配器选择是否使用及传入哪些字段。
- `src/models/protocols/<协议>/adapter.ts`：已实现五协议 testProvider 的路径、认证和响应检查；OpenAI Responses 仅复用本次目录检查，生成能力仍待单独验证。
- Go Service：配置校验、加密凭据、版本与验证凭据、持久化；Node 只接收本次调用快照。

模型调用路径为 RPC → ModelService → 协议 Adapter → shared/http。shared 面向整个 Runtime，依赖方向为业务模块 → shared，公共工具不反向引用业务。Service 直接编排业务；适配器用策略模式隔离协议差异，共享 HTTP 和配置边界；普通对象实现接口。Node 不访问业务数据库，持久化仍由 Go Service/Repository 负责。

供应商预设位于 `apps/web/src/features/agent-settings/provider-presets.ts`，负责表单的品牌、默认地址和协议选择；Go 保存 presetId 与实际连接配置。DeepSeek 预设选择 openai 协议并使用 DeepSeek 地址，Runtime 通过 getProtocolAdapter("openai") 复用协议实现。这里的 openai 是协议标识，不代表请求发往 OpenAI。持久化协议值、adapterRevision 和 RPC 字段保持原契约。

Runtime 的 providerId 是连接记录 ID，当前快照不包含品牌策略。遇到供应商专有能力时，再定义明确的供应商配置/策略并组合协议；不按显示名或域名猜品牌，也不为每个品牌复制协议代码。现有预设不代表完整的 Runtime 供应商策略或业务已实现。

Axios 已作为 Runtime 的直接依赖锁定。HTTP 工具使用 arraybuffer 响应保留原始字节，再严格解码 JSON；非 2xx 的正文同样受响应大小限制，只用于客户端接收，不回显或记录。超时/取消信号覆盖接收过程，未完成接收时可能先报告超时、网络错误或响应超限。环境变量代理不隐式接入；配置中的代理 API 地址仍按 baseUrl 使用。

供应商拒绝应返回规范化 failed 检查；基础设施错误走 RPC 错误。未实现时不得返回 passed，也不要把 NotImplementedError 转成成功或普通供应商失败。将 signal 传入 getJson，业务自身也应检查取消，避免请求已结束仍进行调用。模型测试 Service 在处理取消和测试超时后，通过 toTestFailure 转换预期错误；其他 Runtime 模块可复用 HTTP 工具，并按各自业务解释状态码。

当前下一步是 Go providers.go 中的 TestProvider：Node 协议与 ModelService.testProvider 已由用户实现。本地完整教学代码见根目录 [testProvider 教程](../../MODEL_CONFIGURATION_TESTING.md)，该文件不提交，其他检出环境可能不存在。Go 的版本复核、凭据解密、RPC 和状态持久化不属于本次 Node 框架实现。

框架参考：[gRPC Node 基础](https://grpc.io/docs/languages/node/basics/)、[取消传播](https://grpc.io/docs/guides/cancellation/)、[proto-loader 类型生成](https://github.com/grpc/grpc-node/blob/master/packages/proto-loader/README.md)。
