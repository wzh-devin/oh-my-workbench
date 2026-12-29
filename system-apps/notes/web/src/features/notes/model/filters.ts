import { createRuleEditor } from "@workbench/rules-react/editor"
import type { FilterField } from "@workbench/rules-react/types"
import type { RuleNode } from "@workbench/rules-core"
import config from "../../../../../api/contracts/rules/notes.json"
import type { Notebook } from "./model"

const editor = createRuleEditor(config, { strict: false })
export const { toRule: noteRule, toQuery: noteRuleToQuery } = editor

/** 查询只使用明文元数据，笔记本选项来自当前工作区。 */
export const noteFields = (notebooks: Notebook[]): FilterField[] =>
  editor.buildFields({
    notebookId: {
      options: [
        { value: "unfiled", label: "未分类" },
        ...notebooks.map((book) => ({ value: book.id, label: book.name })),
      ],
    },
  })

/** 仅当完整规则必然要求加锁时继承，OR 分支不能被误当成 AND。 */
export const noteViewRequiresUnlock = (
  node: RuleNode,
  negated = false
): boolean => {
  if (node.kind === "not") return noteViewRequiresUnlock(node.child, !negated)
  if (node.kind === "all" || node.kind === "any") {
    const every = (node.kind === "any") !== negated
    return (
      node.children.length > 0 &&
      (every
        ? node.children.every((child) => noteViewRequiresUnlock(child, negated))
        : node.children.some((child) => noteViewRequiresUnlock(child, negated)))
    )
  }
  if (
    node.kind !== "condition" ||
    node.args[0]?.kind !== "fact" ||
    node.args[0].path !== "requiresUnlock" ||
    node.args[1]?.kind !== "constant"
  )
    return false
  if (node.op !== "eq" && node.op !== "ne") return false
  const { value } = node.args[1]
  return (
    typeof value === "boolean" &&
    ((node.op === "eq" && value) || (node.op === "ne" && !value)) !== negated
  )
}
