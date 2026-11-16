# Agent Runtime

本地进度与交接见根目录 [模型配置模块任务书](../../MODEL_CONFIGURATION_PLAN.md)。任务书仅本地保留，其他检出环境可能没有该文件。

Runtime 已实现服务商连接测试、供应商模型目录，以及指定 modelId 的文本生成、流式输出和工具调用检查。Go 负责配置、凭据、版本、验证签发与持久化；Node 只处理本次调用快照。Health 表示进程和 RPC 正常，不代表模型可用。

## 开发

在根目录执行 `pnpm dev:agent-runtime`、`pnpm dev:api`、`pnpm dev:web`，或使用已有 VS Code Go + Node 联合调试配置。API 启动会执行现有 Goose 迁移。

默认 Unix socket 为 `/tmp/oh-my-workbench-<uid>/runtime.sock`；两端可通过 `AGENT_RUNTIME_SOCKET` 指定同一绝对路径，父目录须属于当前用户且权限为 0700。启动会探测已存在的 socket：拒绝覆盖存活实例，只自动回收当前用户拥有、明确拒绝连接且文件身份未变化的遗留 socket。普通文件、软链接或无法确认状态的路径不会被清理。SIGINT/SIGTERM 正常关闭；调试器强制结束留下的 socket 可在下次启动恢复。

修改契约后在根目录运行 `pnpm generate:grpc`，不要手改 Go/TS 生成文件。本次实现没有修改 gRPC 契约。

## 分层

- `src/models/service.ts`：目录、连接与模型测试编排；总超时、取消、检查结果。
- `src/models/connection.ts`、`errors.ts`：配置/认证边界与公开错误转换。
- `src/models/protocols/<协议>/adapter.ts`：静态协议策略入口；`model.ts` 负责各协议模型调用，`catalog.ts` 复用有界分页，`testing.ts` 复用测试请求与结果校验。
- `src/shared/http.ts`：Axios JSON POST/GET、增量 SSE/NDJSON、1 MiB 解压后响应上限、取消、禁止重定向及错误脱敏。公共工具不依赖模型模块，不读取环境代理。
- `src/rpc/server.ts`、`socket.ts`：RPC 边界与本地 socket 生命周期。

供应商品牌预设仍由 Web 管理，Runtime 按明确的协议配置选择策略；例如 DeepSeek 复用 OpenAI Chat 协议。模型目录只来自配置的供应商接口，不使用 Pi 模型注册表，也不会将目录声明的能力标为已验证。

## 目录与模型验证

| 协议 | 目录 | 指定模型调用 | 流格式 |
| --- | --- | --- | --- |
| openai | GET models | POST chat/completions | SSE |
| openai-responses | GET models | POST responses | SSE |
| anthropic | GET v1/models，after_id 分页 | POST v1/messages | SSE |
| gemini | GET models，pageToken 分页 | POST models/{id}:generateContent / streamGenerateContent | SSE |
| ollama | GET api/tags | POST api/chat | NDJSON |

目录保留配置的路径前缀，最多 20 页、2000 个候选模型，超限明确失败而非静默返回部分结果。Gemini 过滤明确不支持 generateContent 的条目。目录结果仅是候选项，添加前仍须实际生成验证。

每次模型测试总时限为 min(timeoutMs, 110 秒)，目录为 min(timeoutMs, 25 秒)。文本生成始终检查；streaming/tools 由调用者选择，各自发起独立请求。生成必须返回非空文本，流式必须收到内容和正常终止信号，工具必须返回 connection_test 和预期参数；不会执行供应商返回的工具代码。取消不转换成成功，HTTP 200、目录命中、思考内容或错误信封均不能代替生成成功。

OpenAI Chat 的工具测试使用 `tool_choice: "auto"`，通过固定提示引导调用，再严格检查工具名称与参数。DeepSeek 默认思考模式拒绝 `required` 或强制指定工具，因此测试不强制工具选择，也不擅自关闭思考模式。HTTP 400/422 返回固定的参数拒绝文案与状态码，不暴露供应商原始正文。参见 [DeepSeek tool_choice 约束](https://api-docs.deepseek.com/api/create-chat-completion/)。

默认参数按协议显式映射；不能解释的参数拒绝测试。providerOptions 表示协议原生参数（Gemini 为 generationConfig、Ollama 为 options），禁止替换 model、消息、流模式、测试工具和输出上限等受控字段。测试输出上限取配置限额与 1024 token 的较小值，使用固定短提示。OpenAI Chat 在 max_tokens 被 HTTP 400 拒绝时，仅改为 max_completion_tokens 重试一次，两次输出限额相同。Responses 请求设置 store=false。

## 验证

`pnpm --filter @workbench/agent-runtime typecheck`；本地测试集中位于 `test/`，不提交。协议回归使用本地 HTTP 服务，跨进程回归使用真实 Go/Node gRPC；真实供应商与 modelId 的验收由用户执行，本地通过不证明真实模型可用。

协议依据：[OpenAI Chat](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)、[Responses](https://developers.openai.com/api/reference/resources/responses/methods/create)、[Anthropic 流](https://platform.claude.com/docs/en/build-with-claude/streaming)、[Gemini](https://ai.google.dev/api/generate-content)、[Ollama Chat](https://docs.ollama.com/api/chat)。
