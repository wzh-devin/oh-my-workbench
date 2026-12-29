# 工作台规则 SDK

版本 0.1.0。规则文档使用 `schemaVersion: 1`。工作台与独立应用在构建时引入 SDK。每个应用自行保存视图、查询数据和检查权限，执行筛选无需调用其他服务。

| 目录 | 职责 |
| --- | --- |
| `core/` | `@workbench/rules-core` 定义文档、字段、操作符和本地预览 |
| `react/` | `@workbench/rules-react` 提供 RuleFilters、条件分组和表单与文档的双向转换 |
| `go/` | 规则编译、内存求值、决策集、SQL 条件与参数绑定 |

## 配置入口

| 应用 | 各独立应用仓库内的配置文件 | 可信列映射与特殊查询 |
| --- | --- | --- |
| 资产 | `api/contracts/rules/assets.json` | `api/internal/repository/assets_query.go` |
| 邮箱 | `api/contracts/rules/mail.json` | `api/internal/repository/mail_query.go` |

前端直接导入 JSON，Go 用 `go:embed` 读取同一文件。修改声明后重新构建对应应用。用户在视图里编辑的条件和分组可随时保存。编辑器可见字段、控件和服务端允许的操作符由应用开发者管理。

例如应用的标题字段可以在 `fields` 下这样声明。

```json
{
  "title": {
    "type": "string",
    "operators": ["eq", "ne", "contains"],
    "editor": {
      "label": "标题",
      "type": "text",
      "placeholder": "输入标题",
      "operatorLabels": { "contains": "包含关键词" }
    }
  }
}
```

- `type` 是规则值类型，`editor.type` 是输入控件类型。布尔字段也可用 `select` 展示有业务含义的选项。静态选项写在 `editor.options`，动态列表、图标、特殊日期控件由 `buildFields` 注入。
- `operators` 同时决定下拉选项和服务端可执行的操作。修改显示名称不改变已保存的字段键。删除操作符会让使用它的旧条件校验失败。仅想隐藏菜单选项时使用 `editor.hiddenOperators`，它不影响服务端授权。
- `context` 声明相对日期等运行时值。应用保存 `today` 等名称，查询时按本次日期计算。不要在视图里保存展开后的日期。
- `limits` 定义文档字节数、深度、节点数、数组长度和单个字符串的字节数。节点数包含操作数。业务字段还有各自的约束，例如优先级范围、标签长度和文件大小。

## 接入流程

1. 用 `createRuleEditor(config, options)` 读取声明。`options.parse` 只处理自定义格式，例如逗号分隔的标签。将 `buildFields(...)` 的结果传给 `RuleFilters`。表单用 `mode="inline"`，列表默认使用弹出层。
2. 预览用 `toRule(query, false)` 跳过尚未填写的条件。保存和批量操作必须用 `toRule(query, true)`。编辑已保存视图用 `toQuery(document)`。还原组合取反时按德摩根律下推，保留原条件含义。
3. 在应用仓库用 `rules.MustSQLFilter(config, columns)` 注册静态字段。新增数据字段要同时配置可信列映射。通用比较支持 `eq/ne/lt/lte/gt/gte` 和 `is_null`。包含、标签集合及特殊空值语义由应用的条件渲染函数处理。
4. 使用 `filter.Compile(document, context, render)`。Go 引擎对同一份编译结果生成带括号的条件和有序参数。SQL 只能引用服务端定义的列，用户输入通过 `Args` 绑定。所有分支的清单、文件夹等资源引用都要由应用检查归属，再与用户范围一起执行查询。

## 构建边界

工作台使用 pnpm workspace 和本地 Go 模块。另两个仓库通过 `file:` 和 Go `replace` 使用同级 `oh-my-workbench/packages/rules`。本地修改 SDK 后，在使用它的独立应用的 `web/` 下运行 `pnpm install --frozen-lockfile` 同步包内容。React 包使用宿主已有的 `@/components/ui`、`@/components/reui/cascader` 和 `@/lib/utils`。Tailwind 通过 `@source` 扫描共享组件。

当前没有发布到包仓库。以后发布固定版本时，可将两个独立应用的前端本地路径改为对应包版本，移除 Go 模块的本地替换，重新生成锁文件。运行时无需加载 SDK 源码或挂载其他仓库。
