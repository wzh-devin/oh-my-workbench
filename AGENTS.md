# 规则要求
1. 如果没有明确要求，严禁开启使用多智能体，可以询问，但不能自己做决定
2. 严禁自己主动提交git记录，我审查之后，会明确说明提交与否
3. 不要自己主观臆测新增git工作树
4. 删除多余的标语、说明文字和次要标签。如果删除完界面就看不懂，说明布局本身就有问题，需要重新设计。
5. 每次修改都需要兼顾用户体验、开发体验和 AI Agent 的使用体验，三个都要变好，而且不能破坏现有功能。
6. `apps/*` 和 `packages/*` 的自动化测试均集中放在所属子项目根目录的 `test/<模块>/`，例如 `apps/api/test/<模块>/xxx_test.go`、`apps/web/test/<模块>/xxx.test.tsx`、`packages/<包名>/test/<模块>/xxx.test.ts`；测试辅助代码、mock、fixtures及测试专用脚本也放在对应 `test/` 内。禁止在业务源码中散放测试文件，禁止另建并存的 `tests/` 或 `__tests__/`。Go 测试通过导出接口或 HTTP 入口验证，不为测试搬动业务源码或专门开放私有实现。测试文件继续保留本地、不提交；业务试运行功能不属于自动化测试。
7. 每次编写或修改代码前，必须评估是否存在适用的设计模式，并检查本次功能与相关既有功能能否通过设计模式改善职责划分、复用和维护成本。方案或审查记录应简述评估结论：采用时说明解决的真实问题和维护收益；直接实现更清晰时说明理由。以代码优雅、整洁、可读和可维护为目标，避免为套用模式引入无实际收益的抽象或扩大改动范围。
8. 可用模型列表必须来自项目自行维护的目录或供应商接口，不得直接使用 pi agent 底层的模型目录。添加模型需提供针对指定 `modelId` 的实际调用验证；服务商连接成功或模型出现在列表中，都不能代替模型可用性测试。
9. 展开/折叠、显隐等界面状态切换必须有适当的过渡动画，避免瞬间跳变；优先复用组件已有动效，保持已确认外观，不为动效添加额外底色或装饰。兼顾系统“减少动态效果”偏好，使用短淡入淡出或即时变化；键盘焦点反馈保持及时。

10. 手写源码中的显式 `import` 别名统一使用不带前导下划线的小写蛇形命名（`snake_case`），例如 `agent_domain`、`agent_req`、`agent_resp`，与本地变量的驼峰命名区分。这是项目约定，不宣称为语言官方推荐风格；不要求未设置别名的导入强行改名。Go 单独的 `_` 副作用导入保留原语义；自动生成文件遵循生成器输出。React Hook、直接用于 JSX 标签的组件及 React 命名空间保留框架识别需要的名称形式。新增或修改别名时同步所有引用；用户已于 2026-11-15 授权现有显式别名全局迁移为本规则，后续不得擅自扩大为业务逻辑修改。

前端源码位于 `apps/web/src/`；下文的 `components/ui`、`components/reui` 等源码路径均相对此目录。ReUI/shadcn CLI 从 `apps/web/` 运行。

规则筛选器统一使用 `components/shared/rule-filters.tsx` 的 `RuleFilters`，以视图规则编辑器为样式基准；默认弹出式，视图表单使用 `mode="inline"`。业务页面只传 `fields`、`query`、`onQueryChange` 及必要的业务文案，不另写面板、操作栏或通用筛选文案。新增组合规则时直接计算规则树，禁止展平后丢失 AND/OR 与嵌套语义。

## 项目设计规范

新增、修改或审查前端界面前，先读取根目录 [DESIGN.md](DESIGN.md)，并结合 `.agents/skills/reui/SKILL.md` 执行。设计规范以本项目已安装组件、主题和已确认外观为基准；实际尺寸、变体与动效仍以组件实现为准。

## 模型配置模块跨会话交接

涉及模型配置或其 Node Runtime 时，先读取根目录 [MODEL_CONFIGURATION_PLAN.md](MODEL_CONFIGURATION_PLAN.md)，再核对当前步骤的源码与用户改动。该任务书仅本地保留，禁止暂存或提交（包括强制添加），提交其他代码的授权不包含它。该文件集中记录进度、业务入口、验证证据与下一步；每次推进、审查或改变决策后同步更新。框架由 Agent 搭建，业务由用户编写，未明确授权不代写业务；不要把占位接口或框架测试通过记为业务完成。

<!-- BEGIN:reui-agent-rules -->
## ReUI design rules (every UI edit, follow-ups included)

This project uses an existing design system: ReUI on shadcn/ui. Keep its look. Generic frontend advice (vary fonts or themes, gradients, page-load or staggered reveals, "2-3 intentional motions", Framer Motion) does not apply here, and other design skills lose where they disagree.

1. Use installed components first (`components/ui`, `components/reui`): tables `data-grid`, filtering `filters`, boards `kanban`, modals `Dialog` or `AlertDialog`, toasts `sonner`. Never set height, radius, padding, shadow or motion on them; use `size`, `variant`, `spacing`.
2. Color: semantic tokens. State: `<Badge variant="success-light">` from `@/components/reui/badge` at default size, or Alert variants. Raw palette only for categorical identity, with its `dark:` pair.
3. Spacing: `gap-*` on the parent: `gap-1` to `gap-2` in a row, `gap-3` to `gap-4` between groups, `gap-6` to `gap-8` between sections. Type: `text-sm` body, `text-xs` meta, nothing smaller; never resize FrameTitle or CardTitle.
4. Motion: installed parts already animate; never retime them. Yours: hover `transition-colors`; reveal `duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]`; transform and opacity only; never `transition-all`, bounce, or a stagger on table rows or lists of 20+; at most 1 entrance per view; `MotionConfig reducedMotion="user"` plus `motion-reduce:`.
5. Every data region: empty state with an action, `Skeleton` loading, inline error with Retry.
6. Before UI code, write the plan from `.agents/skills/reui/SKILL.md` in your reply. Before you finish, run its self-check on the files you changed and fix every hit (2 rounds at most). Full rules: `.agents/skills/reui/SKILL.md`. If that folder is missing, call the `reui` MCP tool `get_agent_skill`.

Managed by the ReUI installer. Edits between the markers are replaced on the next run.
<!-- END:reui-agent-rules -->
