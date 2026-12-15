import type { BadgeProps } from "@/components/reui/badge"

type Tone = NonNullable<BadgeProps["variant"]>

/** 组件状态在列表、预览和详情中使用同一套文案与语义色。 */
export const STATUS: Record<string, { label: string; tone: Tone }> = {
  ready: { label: "可用", tone: "success-light" },
  needs_setup: { label: "需要配置", tone: "warning-light" },
  unsupported: { label: "不支持", tone: "outline" },
  blocked: { label: "已阻止", tone: "destructive-light" },
}

/** 安装记录整体可用性。 */
export const AVAILABILITY: Record<string, { label: string; tone: Tone }> = {
  available: { label: "可用", tone: "success-light" },
  partial: { label: "部分可用", tone: "warning-light" },
  needs_setup: { label: "需要配置", tone: "warning-light" },
  disabled: { label: "已停用", tone: "outline" },
}

/** MCP 连接探测状态。 */
export const CONNECTION: Record<string, { label: string; tone: Tone }> = {
  untested: { label: "未测试", tone: "outline" },
  ready: { label: "已连接", tone: "success-light" },
  failed: { label: "连接失败", tone: "destructive-light" },
  ungranted: { label: "未授权工具", tone: "warning-light" },
}

/** 工具授权：未授权的工具不会出现在对话中，需确认的工具每次调用前请求批准。 */
export const GRANTS = [
  { value: "none", label: "不允许" },
  { value: "read", label: "直接调用" },
  { value: "sensitive", label: "每次确认" },
]

export const KIND_LABEL: Record<string, string> = {
  package: "插件包",
  local_skill: "本地技能",
  connection: "MCP 连接",
}

/** 摘要只显示前 8 位，便于核对与来源索引中的版本。 */
export const shortDigest = (digest?: string) =>
  digest ? digest.slice(0, 8) : ""
