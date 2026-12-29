import {
  compileRule,
  FILTER_OPERATOR,
  type RuleDocument,
} from "@workbench/rules-core"
import { createRuleEditor } from "@workbench/rules-react/editor"

import { formatDateTime } from "@/lib/format-date-time"
import { SOURCE_LABEL, type LogEntry } from "./logs"
import { EVENT_KIND, LOG_STREAM, type Deployment } from "./types"

const LOG_STATE = {
  ISSUE: "issue",
  RECOVERED: "recovered",
  NORMAL: "normal",
} as const
const equality = [FILTER_OPERATOR.EQ, FILTER_OPERATOR.NE]

/** 编辑器与本地规则引擎使用同一份日志字段配置。 */
export const logRuleEditor = createRuleEditor({
  context: {},
  limits: {
    maxDepth: 8,
    maxNodes: 128,
    maxRuleBytes: 8192,
    maxArrayLength: 10,
    maxStringBytes: 16384,
  },
  fields: {
    source: {
      type: "string",
      operators: equality,
      editor: {
        type: "select",
        label: "日志来源",
        options: [
          ...Object.values(LOG_STREAM),
          ...Object.values(EVENT_KIND),
        ].map((value) => ({ value, label: SOURCE_LABEL[value] })),
      },
    },
    state: {
      type: "string",
      operators: equality,
      editor: {
        type: "select",
        label: "日志状态",
        options: [
          { value: LOG_STATE.ISSUE, label: "异常" },
          { value: LOG_STATE.RECOVERED, label: "已恢复" },
          { value: LOG_STATE.NORMAL, label: "正常" },
        ],
      },
    },
    content: {
      type: "string",
      operators: [FILTER_OPERATOR.CONTAINS, ...equality],
      editor: { type: "text", label: "日志内容", placeholder: "输入日志内容" },
    },
    deployment: {
      type: "string",
      operators: [...equality, FILTER_OPERATOR.IS_NULL],
      editor: { type: "select", label: "关联部署" },
    },
    day: {
      type: "string",
      operators: [...equality, FILTER_OPERATOR.GTE, FILTER_OPERATOR.LTE],
      editor: {
        type: "select",
        label: "日志日期",
        operatorLabels: { gte: "不早于", lte: "不晚于" },
      },
    },
  },
})

/** 日期与列表按同一本地时区分组，部署用不可变 ID 匹配。 */
export function logFilterFields(rows: LogEntry[], deployments: Deployment[]) {
  const days = new Set(rows.map((row) => formatDateTime(row.at).slice(0, 10)))
  return logRuleEditor.buildFields({
    deployment: {
      options: deployments.map((d) => ({
        value: d.id,
        label: `#${d.number} · ${d.releaseVersion}`,
      })),
    },
    day: { options: Array.from(days, (value) => ({ value, label: value })) },
  })
}

/** 只在规则变化时编译整棵树；搜索与分组在规则命中的记录中继续缩小范围。 */
export function compileLogFilter(rule: RuleDocument) {
  const matches = compileRule(rule, logRuleEditor.schema, logRuleEditor.limits)
  return (row: LogEntry) =>
    matches(
      {
        source: row.source,
        state: row.recovered
          ? LOG_STATE.RECOVERED
          : row.issue
            ? LOG_STATE.ISSUE
            : LOG_STATE.NORMAL,
        content: [row.message, row.detail].filter(Boolean).join("\n"),
        deployment: row.deployment?.id ?? null,
        day: formatDateTime(row.at).slice(0, 10),
      },
      {}
    )
}
