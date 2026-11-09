# @workbench/agent-tools

Agent 工具源码包。具体工具放在 `src/tools/`，由该目录的 `index.ts` 统一导出，`src/index.ts` 作为包公共入口。

后续工具沿用 Pi 的 `ToolDefinition`，由 Runtime 的 `customTools` 注册。本次只初始化结构，暂未添加工具或接入 Runtime。

在工作区根目录执行以下命令，复用根目录已有的 TypeScript：

```bash
pnpm --filter @workbench/agent-tools typecheck
pnpm --filter @workbench/agent-tools build
```

构建输出位于 `dist/`，包含 JavaScript 和类型声明。新增工具依赖时，再添加到本包的 `package.json`。
