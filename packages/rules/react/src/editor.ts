import { useState } from "react"
import {
  compileRule,
  filterConfigSchema,
  FILTER_OPERATOR as op,
  type FilterOperation,
  type Operand,
  type RuleDocument,
  type RuleNode,
  type RuleSchema,
  type RuleValue,
} from "@workbench/rules-core"
import { createFilterQuery } from "./filters/filters-query"
import type {
  FilterField,
  FilterNode,
  FilterOperator,
  FilterQuery,
} from "./filters/filters-types"

const labels: Record<string, string> = {
  eq: "是",
  ne: "不是",
  lt: "小于",
  lte: "小于等于",
  gt: "大于",
  gte: "大于等于",
  contains: "包含",
  not_contains: "不包含",
  empty: "为空",
  not_empty: "不为空",
  has_any: "包含任意",
  has_all: "包含全部",
}
const inverse: Record<string, string> = {
  eq: "ne",
  ne: "eq",
  lt: "gte",
  gte: "lt",
  gt: "lte",
  lte: "gt",
  empty: "not_empty",
  not_empty: "empty",
  contains: "not_contains",
  not_contains: "contains",
}

type EditorOptions = {
  strict?: boolean
  trim?: boolean
  parse?: Record<
    string,
    (text: string, strict: boolean) => RuleValue | undefined
  >
}

/** 用同一份字段声明生成编辑器操作符、规则文档和本地预览谓词。 */
export function createRuleEditor(input: unknown, options: EditorOptions = {}) {
  const { fields, context, limits } = filterConfigSchema.parse(input)
  const schema: RuleSchema = {
    facts: Object.fromEntries(
      Object.entries(fields).map(([key, f]) => [key, f.type])
    ),
    operators: Object.fromEntries(
      Object.entries(fields).map(([key, f]) => [key, f.operators])
    ),
    context,
  }

  /** 只有允许使用的操作符才出现在下拉框中。否定的包含和空值判断共用同一条协议。 */
  function operators(
    field: string,
    copy: Record<string, string> = {}
  ): FilterOperator[] {
    const config = fields[field]
    const values = config.operators.flatMap((value): string[] => {
      if (value === op.IS_NULL || value === op.IS_EMPTY)
        return ["empty", "not_empty"]
      return value === op.CONTAINS ? [value, "not_contains"] : [value]
    })
    return values.map((value) => ({
      value,
      label: copy[value] ?? labels[value],
      ...(config.editor?.hiddenOperators?.includes(value as FilterOperation)
        ? { hidden: true }
        : {}),
      ...(values.includes(inverse[value]) ? { inverse: inverse[value] } : {}),
      ...(value === "empty" || value === "not_empty"
        ? { arity: "none" as const }
        : {}),
    }))
  }

  /** 静态字段由声明生成，应用只注入运行时选项、图标和自定义控件。 */
  function buildFields(
    overrides: Record<
      string,
      Omit<FilterField, "id" | "label" | "type" | "operators">
    > = {}
  ): FilterField[] {
    const result: FilterField[] = []
    for (const [id, { editor }] of Object.entries(fields)) {
      if (!editor) continue
      const { label, type, options, placeholder, operatorLabels } = editor
      result.push({
        label,
        type,
        options,
        placeholder,
        ...overrides[id],
        id,
        operators: operators(id, operatorLabels),
      })
    }
    return result
  }

  /** 解析用户输入，日期上下文保留名称，具体日历日由每次执行决定。 */
  function operand(
    field: string,
    raw: unknown,
    strict: boolean
  ): Operand | undefined {
    const { type } = fields[field]
    if (
      typeof raw !== "string" &&
      typeof raw !== "number" &&
      typeof raw !== "boolean"
    )
      throw new Error("请检查筛选条件")
    const text = options.trim ? String(raw).trim() : String(raw)
    if (!text) {
      if (strict) throw new Error("请补全筛选条件")
      return
    }
    if (
      type === "date" &&
      Object.hasOwn(context, text) &&
      context[text] === type
    )
      return { kind: "context", path: text }
    let value: RuleValue | undefined
    if (options.parse && Object.hasOwn(options.parse, field))
      value = options.parse[field](text, strict)
    else if (type === "boolean") {
      if (text !== "true" && text !== "false") throw new Error("请选择有效状态")
      value = text === "true"
    } else if (type === "number") value = Number(text)
    else value = text
    if (value === undefined) {
      if (strict) throw new Error("请补全筛选条件")
      return
    }
    return {
      kind: "constant",
      value,
      ...(type === "date" || type === "timestamp" || type.endsWith("[]")
        ? { type }
        : {}),
    }
  }

  /** 保存时拒绝未完成的条件，临时预览忽略仍在编辑的空值。 */
  function toRule(
    query: FilterQuery,
    strict = options.strict ?? true
  ): RuleDocument {
    /** 递归保留分组，节点取反与反向操作符同时出现时相互抵消。 */
    function convert(node: FilterNode, depth: number): RuleNode | null {
      if (depth > limits.maxDepth)
        throw new Error(`规则最多嵌套 ${limits.maxDepth} 层`)
      if (node.type === "group") {
        const children = node.rules
          .map((child) => convert(child, depth + 1))
          .filter((child) => child !== null)
        if (children.length === 0) {
          if (strict && depth > 1) throw new Error("条件分组不能为空")
          return null
        }
        return { kind: node.combinator === "or" ? "any" : "all", children }
      }
      const field = node.path.join(".")
      if (!Object.hasOwn(fields, field)) throw new Error("未知筛选字段")
      const empty = node.operator === "empty" || node.operator === "not_empty"
      if (
        !node.operator ||
        (!empty && (node.value == null || node.value === ""))
      ) {
        if (strict) throw new Error("请补全筛选条件")
        return null
      }
      const config = fields[field]
      const operation = empty
        ? config.operators.includes(op.IS_EMPTY)
          ? op.IS_EMPTY
          : op.IS_NULL
        : node.operator === "not_contains"
          ? op.CONTAINS
          : node.operator
      if (!config.operators.includes(operation as FilterOperation))
        throw new Error("该字段不支持此操作符")
      const args: Operand[] = [{ kind: "fact", path: field }]
      if (!empty) {
        const right = operand(field, node.value, strict)
        if (!right) return null
        args.push(right)
      }
      const condition: RuleNode = { kind: "condition", op: operation, args }
      return Boolean(node.negated) !==
        (node.operator === "not_contains" || node.operator === "not_empty")
        ? { kind: "not", child: condition }
        : condition
    }
    const document: RuleDocument = {
      schemaVersion: 1,
      root: convert(query, 1) ?? { kind: "constant", value: true },
    }
    compileRule(document, schema, limits)
    return document
  }

  /** 还原分组，按德摩根律下推取反，避免误把 OR 展平成 AND。 */
  function toQuery(document: RuleDocument): FilterQuery {
    compileRule(document, schema, limits)
    let sequence = 0
    /** 常量按当前分组的逻辑合并，普通条件恢复为控件可编辑的值。 */
    function convert(node: RuleNode, negated = false): FilterNode | boolean {
      if (node.kind === "constant") return node.value !== negated
      if (node.kind === "not") return convert(node.child, !negated)
      if (node.kind === "all" || node.kind === "any") {
        const and = (node.kind === "all") !== negated
        const children = node.children.map((child) => convert(child, negated))
        if (children.some((child) => child === !and)) return !and
        const rules = children.filter(
          (child): child is FilterNode => typeof child !== "boolean"
        )
        return rules.length
          ? {
              id: `group-${++sequence}`,
              type: "group",
              combinator: and ? "and" : "or",
              rules,
            }
          : and
      }
      const [fact, right] = node.args
      if (fact.kind !== "fact") throw new Error("视图规则无法编辑")
      const value =
        right?.kind === "context"
          ? right.path
          : right?.kind === "constant"
            ? Array.isArray(right.value)
              ? right.value.join("，")
              : String(right.value)
            : undefined
      const empty = node.op === op.IS_NULL || node.op === op.IS_EMPTY
      const namedInverse = negated && (empty || node.op === op.CONTAINS)
      const operator = empty ? "empty" : node.op
      return {
        id: `rule-${++sequence}`,
        type: "rule",
        path: fact.path.split("."),
        operator: namedInverse ? inverse[operator] : operator,
        value,
        negated: negated && !namedInverse,
      }
    }
    const root = convert(document.root)
    if (root === true) return createFilterQuery()
    if (root === false) {
      // 空查询表示全部记录，用互斥的布尔条件表示恒假。
      const field = Object.keys(fields).find(
        (key) =>
          fields[key].type === "boolean" &&
          fields[key].operators.includes(op.EQ)
      )
      if (!field) throw new Error("当前字段无法编辑恒假条件")
      return createFilterQuery(
        ["true", "false"].map((value) => ({
          id: `rule-${++sequence}`,
          type: "rule",
          path: field.split("."),
          operator: op.EQ,
          value,
        }))
      )
    }
    return root.type === "group" ? root : createFilterQuery([root])
  }
  return { schema, limits, buildFields, toRule, toQuery }
}

/** 只在预览规则有效时同步更新查询和请求参数，避免错误输入让列表渲染失败。 */
export function useRuleQuery(
  toRule: (query: FilterQuery, strict: boolean) => RuleDocument,
  report: (message: string) => void
) {
  const [filter, setFilter] = useState(() => {
    const query = createFilterQuery()
    return { query, rule: toRule(query, false) }
  })
  /** 保留最后一次成功的查询，避免失败后放宽用户选择的范围。 */
  function setQuery(query: FilterQuery) {
    try {
      const rule = toRule(query, false)
      setFilter({ query, rule })
      return true
    } catch (error) {
      report(
        error instanceof Error && error.name !== "ZodError"
          ? error.message
          : "请检查筛选条件和长度限制"
      )
      return false
    }
  }
  return { ...filter, setQuery }
}
