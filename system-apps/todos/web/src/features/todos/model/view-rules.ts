import {
  compileRule,
  type RuleDocument,
  type RuleNode,
} from "@workbench/rules-core"
import { createRuleEditor } from "@workbench/rules-react/editor"
import config from "../../../../../api/contracts/rules/todos.json"
import type { Todo } from "./model"
import type { TodoView } from "./configuration"
import { offsetDate } from "./task-rules"

const editor = createRuleEditor(config, {
  trim: true,
  parse: {
    /** 优先级引用固定编号，名称可由用户修改。 */
    priority(text) {
      const number = Number(text)
      if (![1, 2, 3, 4].includes(number)) throw new Error("请选择有效的优先级")
      return number
    },
    /** 保持预览与任务搜索列的大小写处理一致。 */
    text(value) {
      if (value.length > 200) throw new Error("匹配文本最多 200 字")
      return value.toLowerCase()
    },
    /** 中英文逗号都可分隔标签，同一标签只匹配一次。 */
    tags(value) {
      const tags = [
        ...new Set(
          value
            .split(/[,，]/)
            .map((v) => v.trim())
            .filter(Boolean)
        ),
      ]
      if (
        !tags.length ||
        tags.length > config.limits.maxArrayLength ||
        tags.some((v) => [...v].length > 24)
      )
        throw new Error(
          `标签最多 ${config.limits.maxArrayLength} 个，每个最多 24 字`
        )
      return tags
    },
  },
})
export const {
  buildFields: buildTodoFields,
  toRule: queryToRule,
  toQuery: ruleToQuery,
} = editor

export const DATE_PRESETS = [
  { value: "today", label: "今天" },
  { value: "yesterday", label: "昨天" },
  { value: "tomorrow", label: "明天" },
]

/** 先检查引用再编译，清单被删除时整个视图失效，不把条件静默放宽。 */
export const compileTodoViews = (
  views: TodoView[],
  listIds: string[],
  today: string
) =>
  views.map((view) => {
    try {
      const check = (node: RuleNode): void => {
        if (node.kind === "all" || node.kind === "any")
          node.children.forEach(check)
        else if (node.kind === "not") check(node.child)
        else if (
          node.kind === "condition" &&
          node.args[0]?.kind === "fact" &&
          node.args[0].path === "listId"
        ) {
          const value = node.args[1]
          if (
            value?.kind === "constant" &&
            !listIds.includes(String(value.value))
          )
            throw new Error("规则引用的清单已删除，请编辑视图")
        }
      }
      check(view.filterQuery.root)
      const predicate = compileTodoRule(view.filterQuery, today)
      return {
        view,
        error: null,
        match: predicate,
      }
    } catch (error) {
      return {
        view,
        error: error instanceof Error ? error.message : "视图规则无效",
        match: () => false,
      }
    }
  })

/** 固定日期上下文并编译一次，同一条件复用于当前快照中的任务。 */
export const compileTodoRule = (document: RuleDocument, today: string) => {
  const predicate = compileRule(document, editor.schema, editor.limits)
  const readsText = (node: RuleNode): boolean =>
    node.kind === "all" || node.kind === "any"
      ? node.children.some(readsText)
      : node.kind === "not"
        ? readsText(node.child)
        : node.kind === "condition" &&
          node.args.some((arg) => arg.kind === "fact" && arg.path === "text")
  const needsText = readsText(document.root)
  const context = {
    today,
    yesterday: today ? offsetDate(today, -1) : "",
    tomorrow: today ? offsetDate(today, 1) : "",
  }
  return (todo: Todo) =>
    !!today &&
    predicate(
      {
        done: todo.done,
        listId: todo.listId,
        priority: todo.priority,
        tags: todo.tags,
        plannedFor: todo.plannedFor,
        dueDate: todo.dueDate,
        text: needsText ? taskSearchText(todo) : "",
      },
      context
    )
}

/** 只从确定的 AND 等值条件派生新任务字段，不猜测 OR 或取反分支。 */
export const viewTaskDefaults = (
  view: TodoView | undefined,
  today: string
): Partial<Todo> => {
  const result: Partial<Todo> = {}
  const walk = (node: RuleNode) => {
    if (node.kind === "all") node.children.forEach(walk)
    else if (
      node.kind === "condition" &&
      node.op === "eq" &&
      node.args[0]?.kind === "fact"
    ) {
      const field = node.args[0].path,
        operand = node.args[1]
      const value =
        operand?.kind === "constant"
          ? operand.value
          : operand?.kind === "context"
            ? operand.path === "today"
              ? today
              : operand.path === "yesterday"
                ? offsetDate(today, -1)
                : offsetDate(today, 1)
            : undefined
      if (
        (field === "dueDate" || field === "plannedFor") &&
        typeof value === "string"
      )
        result[field] = value
      if (field === "priority" && typeof value === "number")
        result.priority = value
      if (field === "listId" && typeof value === "string") result.listId = value
    }
  }
  if (view && today) walk(view.filterQuery.root)
  return result
}

export const taskSearchText = (todo: Todo) =>
  `${todo.title} ${todo.note} ${todo.tags.join(" ")} ${todo.steps.map((step) => step.title).join(" ")}`.toLowerCase()
