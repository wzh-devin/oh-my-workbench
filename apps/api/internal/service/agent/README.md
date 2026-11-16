# 模型配置业务入口

本地开发时，模块进度、当前步骤和跨会话交接统一记录在根目录 [模型配置模块任务书](../../../../../MODEL_CONFIGURATION_PLAN.md)。接续前先读取任务书并核对源码；本指南只解释文件职责。 任务书仅本地保留、不提交，其他检出环境可能没有该文件。

已接好 HTTP → Router → Service → Repository，以及 Service → Go gRPC Client → Node ModelService。服务商与模型各 5 个 CRUD 入口已实现。`TestProvider`、`ListCatalog`、`TestModel` 仍返回 HTTP 501；新增模型和修改调用配置要求匹配的后端验证凭据，真实测试与签发尚待实现，因此暂不能从正常业务流程取得新凭据。

## 已有基础设施

- `internal/router/agent`：注册路由，复用登录会话，检查管理员身份，限制请求体为 64 KiB，拒绝未知 JSON 字段和多份 JSON，检查 ID/版本/基础字段，统一响应信封与错误映射。请求与响应正文不写入 HTTP 日志。
- `internal/domain/req/agent`、`resp/agent`：独立请求和公开响应，不嵌入 Repository 记录；业务 ID 以字符串传输。
- `internal/domain/agent.Config`：对象字段保持为 RawMessage，保留未知扩展字段和大整数；`shared/jsonconfig` 提供读写、递归 Merge 和比较用字段投影，`domain/agent` 提供服务商/模型配置校验及执行字段选择。CRUD 主体直接调用这些能力。
- `repository.Store.AgentModelProvider`、`AgentModel`：提供 List/Get/Lock/Create/Update/Delete，Provider.Write 统一事务。Repository 将不存在、唯一性错误转换成业务错误，Service 编排版本检查与关联保护。所有写事务先按服务商 ID 升序加锁，再按模型 ID 升序加锁；批量操作整批成功或回滚。
- `shared/validation.ValidText`：资产与模型共用文本校验；`DeleteBatchRequest.SortedItems` 整理批量请求、拒绝重复项并固定操作顺序。无需在每个 Service 复制辅助函数。
- `Runtime`：业务只依赖此接口与 `domain/dto/agent`，不导入 gRPC 生成类型。
- `Service.credentialKey`：启动时注入并校验现有系统凭据密钥，不需新增环境密钥；构造函数初始化 `Service.cipher`。模型与资产共同调用 `shared/credentialkey` 的 `Encrypt/Decrypt`，业务只处理凭据操作和自己的 AAD，不重复实现 AES-GCM。独立测试可传空密钥，业务操作在缺少密钥时必须拒绝处理凭据；真实模型验证仍待业务接入。
- `internal/platform/agentruntime`：真实 gRPC 客户端、连接释放、错误规范化、取消与超时上限（目录 30 秒、探测 120 秒），单消息上限 1 MiB。业务可通过更短的 context deadline 落实连接的 timeoutMs。
- `app/app.go`：构造客户端和 Service，退出时释放连接；客户端惰性连接，Node 未启动不会阻塞其他模块启动。

## 业务实现

- `providers.go`：安全详情、配置校验、凭据 keep/replace/clear、局部更新和批量删除；存在关联模型时拒绝删除服务商。
- `models.go`：列表、详情、保存、修改、删除、验证凭据消费和状态计算。只查本项目保存的数据，不访问供应商目录。
- `domain/agent/config.go`：服务商与模型字段规则、执行字段投影；`service.go` 复用共享凭据加解密。
- `repository/agent_model_provider.go`、`agent_model.go`：事务内行锁、版本条件更新、唯一性冲突和整批删除。普通 CRUD 没有 SystemSetting 依赖。

请求只允许用户输入；validation、config_revision、密文和时间不能由客户端写入。`enabled` 指针区分缺失与 false。config 按 JSON merge patch 合并，null 删除字段，保留未知扩展、false、0 和大整数。每次更新递增 version；只有有效调用配置或凭据变化才递增 config_revision，名称等元数据修改保留原验证。

模型状态由服务商/模型启用状态、配置完整性、验证版本及 generation 检查计算。`ready` 只代表基础文本生成；工具和流式能力需分别读取对应 checks。服务商调用版本变化使旧模型呈现 needs_retest，无需批量改写模型。

### 验证凭据消费契约

`verifyModel` 只接受后端签名、最长 10 分钟的凭据，绑定 providerId、providerRevision、精确 modelId、有效执行配置 SHA-256 和 adapterRevision。使用系统凭据密钥以 `agent-model-verification:v1` 派生独立 HMAC-SHA256 签名密钥；格式为 `base64url(payload).base64url(signature)`，无填充。不是登录令牌，不复用会话密钥或登录 Claims。

payload 字段见 `modelProof`；时间为 Unix 秒，checks.testedAt 为 RFC3339。必须包含通过的 generation；只接受 generation/streaming/tools 检查。无效格式或签名返回 400，过期或绑定配置不匹配返回 409。同版本局部重测保留其他 checks，旧结果不能覆盖较新的检查。凭据不写入普通 config 或数据库。

有效配置摘要由 `modelExecution` 产生：投影执行字段、规范化键顺序、解析继承协议，adapterRevision 为 `<协议>:1`。后续签发与正式调用必须共用相同解释，改变解释时升级版本。真实供应商测试在数据库事务外执行；回写/签发前重新核验调用版本。

## 后续入口

Node 的服务商测试框架已分层：RPC 调用 `src/models/service.ts` 中的 ModelService，Service 直接编排业务，再调用 `protocols/<协议>/adapter.ts` 中的协议策略。公共 HTTP、配置解析和策略注册已提供。用户已实现 Node testProvider 与五协议连接检查，并通过实际源码的本地 HTTP 和真实 Go↔Node RPC 测试。下一步实现 Go `TestProvider` 的快照、解密、RPC 编排及版本核验；`ListCatalog`、`TestModel` 和模型验证签发继续后续实现。目录必须来自项目维护的数据或供应商接口；不能用目录命中或连接成功替代指定 modelId 的实际生成验证。

## 响应映射

`mapping/provider.go` 声明服务商与模型映射；Goverter 自动生成同名字段赋值和切片循环，生成文件为 `mapping/provider_generated.go`，不要手改。`CredentialConfigured` 显式计算密文是否存在，不表示凭据已验证。空列表输出 `[]`，ID 保留 int64，由响应的 `json:",string"` 标签序列化。

在 `apps/api` 执行 `go generate ./internal/service/agent/mapping` 重新生成；工具版本由 `go.mod` 的 tool 依赖固定。新增响应字段或修改映射规则后，重新生成并审查输出。列表/详情可复用 `mapping.Provider(record)`，列表整体使用 `mapping.Providers(records)`。模型通过 `mapping.Model(record)` 投影后由 Service 计算 Status。不要自动将请求映射后直接写入表模型。

## HTTP 入口

前缀 `/api/agent`，均要求真实管理员登录会话。

| 方法 | 路径 | Service 方法 |
| --- | --- | --- |
| GET | /providers | ListProviders |
| GET | /providers/:id | GetProvider |
| POST | /providers/save | SaveProvider |
| POST | /providers/update | UpdateProvider |
| POST | /providers/deleteBatch | DeleteProviders |
| POST | /providers/test | TestProvider |
| GET | /providers/:id/models | ListCatalog |
| GET | /models?providerId=可选服务商ID | ListModels |
| GET | /models/:id | GetModel |
| POST | /models/save | SaveModel |
| POST | /models/update | UpdateModel |
| POST | /models/deleteBatch | DeleteModels |
| POST | /models/test | TestModel |

`save` 为新增，`update` 带 id/version/patch；删除为 `{"items":[{"id":"123","version":1}]}`。所有 JSON 配置传对象，ID 传十进制字符串。返回沿用 code/message/data。

前端 `apps/web/src/features/agent-settings/model-api.ts` 与现有页面已接入真实 CRUD。新模型/调用配置修改仍需真实测试签发的凭据；三个后续入口返回 501 时页面如实报错。默认模型设置 API 和 Pi Agent 会话尚未实现，默认选择控件保持禁用。

## 验证

在 apps/api 执行 `go build ./...`、`go vet ./...`、`go test -race ./test/agent-models`。集中测试保留本地，不提交。跨进程测试会自动启动隔离 Node 进程，使用临时 Unix socket，不访问业务数据库或供应商。

测试覆盖实际 CRUD 的 HTTP/隔离 PostgreSQL、配置与凭据、签名消费、版本冲突、整批回滚、并发写入与关联保护，以及既有框架与跨进程传输。未配置 `OMW_AGENT_SCHEMA_TEST_DSN` 时数据库测试跳过。签名为测试夹具，不证明任何真实模型可用；仅上述三个后续入口保留 501 断言。
