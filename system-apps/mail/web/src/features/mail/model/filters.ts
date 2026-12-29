import { createRuleEditor } from "@workbench/rules-react/editor"
import config from "../../../../../api/contracts/rules/mail.json"

/** 按邮箱控件的选项值解析，避免把未知状态误当作否。 */
function mailState(value: string) {
  if (["true", "read", "yes"].includes(value)) return true
  if (["false", "unread", "no"].includes(value)) return false
  throw new Error("请选择有效的邮件状态")
}

export const { toRule: mailFilterRule, buildFields: buildMailFields } =
  createRuleEditor(config, {
    strict: false,
    parse: { read: mailState, starred: mailState, hasAttachment: mailState },
  })
