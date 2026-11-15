# Agent Runtime 框架

本地开发时，模块进度与下一步统一见根目录 [模型配置模块任务书](../../MODEL_CONFIGURATION_PLAN.md)。 任务书仅本地保留、不提交，其他检出环境可能没有该文件。

当前只搭模型配置需要的 gRPC 通信。模型业务入口是 `src/models/service.ts` 的 listModels、probeProvider、probeModel；三者均明确抛出 NotImplementedError。Health 只表示进程和 RPC 正常，不表示模型可用。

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
- `src/models/service.ts`：用户实现目录和模型调用；不读业务数据库，不使用 Pi 的模型目录。
- `src/models/types.ts`：业务输入输出类型；业务函数不依赖 gRPC 类型。
- Go Service：配置校验、加密凭据、版本与验证凭据、持久化；Node 只接收本次调用快照。

供应商拒绝应返回规范化 failed 检查；基础设施错误走 RPC 错误。未实现时不得返回 passed。将 signal 传入 fetch，业务自身也应检查取消，避免请求已结束仍进行收费调用。

框架参考：[gRPC Node 基础](https://grpc.io/docs/languages/node/basics/)、[取消传播](https://grpc.io/docs/guides/cancellation/)、[proto-loader 类型生成](https://github.com/grpc/grpc-node/blob/master/packages/proto-loader/README.md)。
