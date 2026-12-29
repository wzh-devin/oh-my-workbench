# 工作台二次验证 SDK

工作台在自己的域名下完成密码或通行密钥验证。子应用前端只转交短期证明，子应用后端决定允许的操作和授权时长。数据密钥、解密逻辑和业务权限由子应用管理。

## 安装

当前版本为 0.1.0。独立构建时，将本目录中的 `go/`、`web/` 和本说明复制到子应用的 `sdk/verification/`。只复制 SDK 源码和依赖清单，排除本地测试和 node_modules。以下路径以子应用的 `web/`、`api/` 和 `sdk/` 同级为例。

- 在 `web/package.json` 的 dependencies 中添加 `"@workbench/verification": "file:../sdk/verification/web"`，运行 `pnpm install` 并保留锁文件。
- 在 `api/go.mod` 添加以下声明，再运行 `go mod tidy`。

```go
require github.com/devin/oh-my-workbench/packages/verification/go v0.1.0

replace github.com/devin/oh-my-workbench/packages/verification/go => ../sdk/verification/go
```

Docker 构建上下文应包含 `sdk/verification/`。前端阶段在 `pnpm install` 前复制 `web/` 包，后端阶段在 `go mod download` 前复制 `go/` 模块。更新快照后重新安装前端依赖并构建两个阶段。

## 浏览器

在用户点击事件中直接调用 `verify`，让 SDK 在第一次网络请求前打开验证窗口。下面的 `post` 代表子应用已有的同源请求客户端，负责校验响应并返回解包后的数据。

```ts
import { verify, type VerificationTarget } from "@workbench/verification"

/** 请求当前编辑器的临时授权。 */
function unlock() {
  const editor = currentEditorId
  return verify({
    challenge: (signal) => post<VerificationTarget>("/challenge", {}, signal),
    complete: (proof) => post<{ expiresAt: string }>("/unlock", { proof }),
    isCurrent: () => currentEditorId === editor,
  })
}
```

`challenge` 返回 `{ workbench, session, challenge }`。其中 workbench 为带协议和可选端口的工作台来源，session 为会话摘要。两个请求必须使用相同的业务上下文。按会话授权时可省略 `isCurrent`。SDK 会检查弹窗来源和窗口对象，取消、超时或上下文改变时不再提交证明。只有后端的授权结果才可用于更新界面。

## Go 服务

1. 启动时调用 `verification.NewFromEnv()`，加载 `OMW_APP_ID`、`OMW_DEPLOYMENT_ID` 和 `OMW_IDENTITY_JWKS`。初始化失败时停止启动。
2. 中间件对每个请求调用 `verifier.Authenticate(r.Header.Get(verification.IdentityHeader), mode)`。浏览器路由传空字符串，私有操作传路由的实际模式。校验失败时拒绝请求。将返回的 `*verification.Identity` 放入请求上下文，按子应用的归属规则核对用户。
3. 每个安装实例复用一个 `verification.Challenges`，零值即可使用。操作范围由后端确定，例如会话摘要加编辑器标识和操作名。同一范围的新挑战会替换旧挑战。

```go
import "github.com/devin/oh-my-workbench/packages/verification/go"

var challenges verification.Challenges

// POST /challenge 只将 target 返回给当前浏览器。
target, err := challenges.Issue(who, scope)

// POST /unlock 使用本次请求的已认证身份、相同范围和请求体中的 proof。
mu.Lock()
defer mu.Unlock()
if err := challenges.Consume(who, scope, proof); err != nil {
    return err
}
grants[scope] = time.Now().Add(5 * time.Minute)
```

上述片段展示两个处理器的核心调用。签发失败时须返回错误，`verification.ErrRateLimited` 表示触发限流。授权写入和主动加锁应使用同一把业务锁，加锁时调用 `challenges.Cancel(scope)` 并撤销已有授权。每个受保护的请求都要检查授权范围和过期时间。

挑战有效期 2 分钟，每个挑战存储每分钟最多签发 20 次。工作台签发的证明有效期 30 秒，只能消费一次。5 分钟是示例中的业务授权时长。挑战只保存在当前进程内，重启后失效，多副本部署需要保证同一会话命中同一进程。请勿记录证明、会话摘要或挑战值。
