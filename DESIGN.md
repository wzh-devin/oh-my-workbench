# oh-my-workbench 设计规范

本文件供开发者与 AI Agent 在新增、修改和审查界面时读取，描述个人工作台现有的设计语言。文档结构参考 [awesome-design-md](https://github.com/VoltAgent/awesome-design-md)，内容依据本项目组件、主题与已确认的交互整理。

## 使用范围与事实源

适用于 `apps/web/`。先读 [AGENTS.md](AGENTS.md) 与 [ReUI 技能](.agents/skills/reui/SKILL.md)，再读本文件；本文件不覆盖用户本次明确要求或项目规则。组件的尺寸、圆角、阴影、状态与动效以已安装实现及其 props 为准。文档与源码不一致时核对事实源，不凭本文重新定义组件。

| 事实源                                                                             | 定义内容                                                |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------- |
| [components.json](apps/web/components.json)                                        | `base-nova`、Base UI、neutral、Lucide、组件别名与注册表 |
| [globals.css](apps/web/src/app/styles/globals.css)                                 | 颜色、字体、圆角、布局变量与共享滚动条                  |
| [基础组件](apps/web/src/components/ui) / [ReUI 组件](apps/web/src/components/reui) | 实际可用的 props、变体、交互与样式                      |
| [应用外壳](apps/web/src/components/app-shell)                                      | 全局导航、模块侧栏、顶栏与详情布局                      |
| [工作台共享组件](apps/web/src/features/workbench/components.tsx)                   | 页面结构、导航、空态与加载恢复入口                      |

## 1. 视觉主题与氛围

个人工作台以处理待办、邮件、资产、笔记及工作流为中心。界面紧凑、平静、以内容和操作为主；Workflow 与 Agent 是其中的模块，不代表整个产品品牌。

- 延续 ReUI / shadcn/ui 的中性色、细边框、克制的层级与线性图标。
- 浅色模式以白色内容面和浅灰分区构成；深色模式以近黑背景和稍亮的内容面区分层级。
- 同类导航、表格、表单保持一致。已确认外观作为基准，复用和交互修正保持原视觉。
- 文案保留名称、数据、状态、操作与必要约束。删除标语、重复说明和次要标签；用布局表达关系。

## 2. 颜色与角色

使用语义类名，颜色值只用于理解现有主题，不能复制为页面内常量。下表来自 `globals.css`；后续主题调整以该文件为准。

| 角色     | 使用方式                             | 浅色值             | 深色值               |
| -------- | ------------------------------------ | ------------------ | -------------------- |
| 页面背景 | `bg-background`                      | `oklch(1 0 0)`     | `oklch(0.145 0 0)`   |
| 主要文字 | `text-foreground`                    | `oklch(0.145 0 0)` | `oklch(0.985 0 0)`   |
| 内容面   | `bg-card text-card-foreground`       | `oklch(1 0 0)`     | `oklch(0.205 0 0)`   |
| 浮层     | `bg-popover text-popover-foreground` | `oklch(1 0 0)`     | `oklch(0.205 0 0)`   |
| 主操作   | `bg-primary text-primary-foreground` | `oklch(0.205 0 0)` | `oklch(0.922 0 0)`   |
| 次级面   | `bg-secondary` / `bg-muted`          | `oklch(0.97 0 0)`  | `oklch(0.269 0 0)`   |
| 辅助文字 | `text-muted-foreground`              | `oklch(0.556 0 0)` | `oklch(0.708 0 0)`   |
| 边框     | `border-border`                      | `oklch(0.922 0 0)` | `oklch(1 0 0 / 10%)` |
| 焦点     | 组件已有的 `ring-ring`               | `oklch(0.708 0 0)` | `oklch(0.556 0 0)`   |

状态通过 [ReUI Badge](apps/web/src/components/reui/badge.tsx) 或 [ReUI Alert](apps/web/src/components/reui/alert.tsx) 的已有变体表达。Badge 的成功、异常、警告、信息分别用 `success-light`、`destructive-light`、`warning-light`、`info-light`，保留默认尺寸；Alert 对应使用 `success`、`destructive`、`warning`、`info`。

不要用裸色阶拼状态标签，也不要把 `text-success`、`text-warning` 当作浅色正文色。ReUI 的状态 `*-foreground` 用于浅色调底，不能假定它是实心状态底上的白字。分类身份色必须同时提供深色模式搭配，图表复用 `chart-*`。

主题由 [ThemeProvider](apps/web/src/components/theme/theme-provider.tsx) 管理，默认跟随系统，支持 light / dark / system；切换主题沿用现有即时切换行为。

## 3. 字体与信息层级

使用本地打包的 `Inter Variable`，中文沿用 `sans-serif` 系统回退。标题与正文共用字体，不额外加载远程字体。

| 内容               | 规则                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------- |
| 正文、普通表格内容 | `text-sm`，通常 `font-normal`                                                          |
| 辅助信息、独立计数 | `text-xs`，按语义用 `text-muted-foreground`                                            |
| 表头、区块标题     | 优先组件默认，通常 `font-medium`                                                       |
| 页面及卡片标题     | 保留既有标题组件字号；不通过 class 重设 `CardTitle` / `FrameTitle`                     |
| 侧栏导航与目录树   | 复用 `InnerNavButton`、`innerNavRowClassName` 与 `InnerNavLabel`，保留现有 sm 控件字号 |
| 数值对齐           | 需要比较时使用 `tabular-nums`                                                          |
| 状态标签           | Badge 默认字号与字重，不缩小                                                           |

新增正文与辅助信息不小于 `text-xs`。同级内容不混用字号和粗细，主列不随意加粗。标题按既有组件使用紧凑字距。

完整时间列通过 `RecordsGrid` 的 `dataType="datetime"` 与 [formatDateTime](apps/web/src/lib/format-date-time.ts) 展示为本地时区 `YYYY/MM/DD HH:mm:ss`；缺失或非法值为“—”。纯日期字段保留日期语义。

## 4. 组件与交互

先找项目共享实现，再找已安装的基础组件；使用之前读取实际 API。当前主要数据页使用 Card 与共享表格，不为套用外部范例新增容器体系。

| 场景                  | 复用入口                                                                                                                                     | 约束                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 业务表格              | [RecordsGrid](apps/web/src/features/workbench/records-grid.tsx)，底层 ReUI `data-grid`                                                       | 标题、工具栏、列宽、排序、加载和分页统一；主内容单行，补充信息按需查看         |
| 规则筛选              | [RuleFilters](apps/web/src/components/shared/rule-filters.tsx)                                                                               | 默认弹出式，视图表单 `mode="inline"`；业务页只传字段、查询、更新回调及必要文案 |
| 分类与子视图          | [InnerPanel](apps/web/src/components/app-shell/inner-panel.tsx) / [InnerSidebarNav](apps/web/src/components/app-shell/inner-sidebar-nav.tsx) | 使用现有左侧分组、分隔线、选中态与窄屏抽屉                                     |
| 目录选择              | [DirectoryTree](apps/web/src/features/assets/components/directory-tree.tsx)                                                                  | 名称选择、行尾箭头展开；箭头保持原有外观，保留层级                             |
| 内容容器              | `components/ui/card.tsx`                                                                                                                     | 用已有 `size` 等 props，不覆盖高度、圆角、内边距或阴影                         |
| 表单控件              | 已安装的 `Button`、`Input`、`Textarea`、`Select` 等                                                                                          | 紧凑区域用支持的 `size="sm"`；不手写替代控件                                   |
| 普通弹窗 / 破坏性确认 | `Dialog` / `AlertDialog`                                                                                                                     | 复用组件的焦点、键盘与动效行为                                                 |
| 详情与编辑面板        | 现有 `Sheet`、[InspectorDock](apps/web/src/components/shared/inspector-dock.tsx) 等共享结构                                                  | 保留内容布局及窄屏切换策略                                                     |
| 操作反馈              | 现有 Sonner toast                                                                                                                            | 成功、失败与校验反馈一次操作只通知一次；失败保留草稿和恢复入口                 |
| 空态与骨架            | 共享 `EmptyState`、`Skeleton`                                                                                                                | 沿用实际内容区域布局，不通过装饰填充空白                                       |

需要看板时按 ReUI 技能选用 `kanban`；当前项目尚未安装，不将它视为已有组件。

文本输入和多行输入必须有与字段含义对应的 placeholder，并保留关联 label；不填真实凭证。仅图标按钮提供 `aria-label`，装饰图标使用 `aria-hidden`。图标统一来自 `lucide-react`。

Base UI 组合使用已安装组件的 `render` API，不套用 Radix 的组合写法。规则树直接保留 AND / OR、嵌套和否定语义，不展平成条件列表。

## 5. 布局、间距与稳定性

沿用“主导航 → 模块侧栏 → 内容区”的应用外壳，页面操作放入既有顶栏入口。同类页面共享分类导航和表格结构，不自行换成顶部分类标签或下拉框。

- 行内元素以父级 `gap-1` 到 `gap-2` 排列，组间 `gap-3` 到 `gap-4`，区块间 `gap-6` 到 `gap-8`；标题与必要说明使用 `gap-0.5`。已安装组件内部间距不重写。
- 一个页面延续已有容器家族，避免 Card 套 Card、Card 与 Frame 互相嵌套，也不用带边框和圆角的 div 仿造容器。
- 搜索、筛选、选择、排序、分页和异步恢复保持外框、标题、工具栏、内容起点与分页区域稳定。批量操作放在常驻入口或菜单，不临时插入操作条推挤内容。
- 使用 `min-w-0`、`min-h-0` 与父级 flex 尺寸链分配空间；滚动归内容区，不用猜测的固定高度撑面板。
- 滚动复用 [ScrollArea](apps/web/src/components/ui/scroll-area.tsx)、表格滚动组件及全局滚动样式，保留键盘访问和长内容查看能力。

## 6. 层级、形状与动效

基础圆角变量 `--radius` 当前为 `0.625rem`。这是组件的事实源，不是让页面自行设置圆角的指令。边框、背景与内容顺序承担主要层级；阴影及浮层遮罩沿用组件，不额外添加渐变、发光、彩色图标底座或悬停浮起效果。

- 已安装组件拥有自身动效，不重设时长或缓动。
- 展开、折叠、显隐必须有适当过渡，优先复用已有组件；不能为动画增加底色、装饰或改变定稿外观。
- 自定义悬停颜色用 `transition-colors`；显隐优先 CSS，使用 `duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]`，仅动画 transform 与 opacity。
- 新增自定义动效不使用全属性过渡、弹跳、逐行表格动画或长列表交错入场。每个视图最多一个入场动效，不为入场额外添加动画。
- 共享侧栏保留既有宽度过渡和拖动行为，不据此给其他内容添加尺寸动画。
- 根部已有 `MotionConfig reducedMotion="user"`；CSS 动效提供 `motion-reduce:`，减少动态效果时使用短淡入淡出或即时变化。键盘焦点及时响应。

## 7. 数据状态与可访问性

每个数据区域都要考虑正常、加载、空数据与失败，状态只更新所属区域，不卸载整页外壳。

| 状态         | 行为                                                                           |
| ------------ | ------------------------------------------------------------------------------ |
| 加载         | 使用贴近真实内容的 `Skeleton`，保持标题、工具栏与分页位置                      |
| 空数据       | 简洁标题和可用操作；已有常驻操作时不重复放按钮，零值图表保留坐标与图例         |
| 加载失败     | 在原区域保留可访问的重试入口及已加载内容；错误反馈沿用现有 toast，避免重复通知 |
| 保存或执行中 | 沿用控件 pending / disabled 状态，防止重复操作                                 |
| 操作失败     | 保留草稿、选择与恢复入口，不在表单底部重复堆提示                               |

保留可见焦点、合理 Tab 顺序、弹层焦点管理与 Escape 行为。导航链接保留当前项语义，异步状态按需使用 `role="status"` / `aria-live`；颜色之外同时提供文字或图标表达状态。

## 8. 响应式行为

复用共享组件的断点和布局，不另建一套“移动版页面”。

- 应用外壳在 `768px` 以下使用移动抽屉；桌面侧栏默认 `200px`，共享拖动范围 `200–480px`。行为由 `InnerSidebar` 统一提供，不在业务路由里单独实现。
- 编辑器检查面板使用 `InspectorDock`：小于 `1024px` 或可用内容行不足时切换为 Sheet。`--inspector-width` 当前为 `340px`。
- 通用抽屉复用 `--sheet-width`，当前为 `32rem`，保留既有视口边距限制。
- 表格、规则编辑区和长内容在自身区域横向滚动，工具栏与整页不能被撑宽。窄屏保留必要操作、名称与恢复入口。
- 保留控件现有命中区域，不为塞下更多信息缩小字号或按钮。

## 9. AI Agent 使用指南

修改界面前按需读取事实源与最相近的现有页面，在回复中完成 ReUI 技能要求的 Surface、Archetype、Container、Density、Regions、States、Motion 计划。先判断能否复用共享组件，以及直接实现是否比新增抽象更清晰。

可使用以下任务描述：

> 按根目录 DESIGN.md 和 AGENTS.md，为现有模块增加列表页。复用 AppShell、左侧分类与 RecordsGrid，保留现有主题和布局；提供加载、空态及失败恢复。

> 按 DESIGN.md 修改现有表单交互。先读取组件 API，保留定稿外观、输入占位、焦点行为、状态过渡和 toast 反馈。

完成 UI 修改后，按 ReUI 技能执行变更文件的 C1–C4 自检及相应类型、lint 检查，并验证相关深浅色、窄屏和状态变化。共享组件修改同步核对同类调用方。只有设计规则本身经用户确认变化时才同步更新本文；不要把单次业务实现或审查历史堆进设计规范。
