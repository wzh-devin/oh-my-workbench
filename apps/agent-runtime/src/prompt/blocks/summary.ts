/** 摘要在模型上下文中的固定外壳，每次 Run 逐字节相同。 */
export function summaryBlock(summary: string): string {
  return [
    "<conversation_summary>",
    "Earlier turns of this conversation were compacted into the summary below. Their tool outputs are gone; call tools again when you need exact data.",
    "",
    summary,
    "</conversation_summary>",
  ].join("\n")
}

/** 摘要轮的固定助手确认语，保证所有供应商都看到交替的用户与助手轮次。 */
export const SUMMARY_ACKNOWLEDGMENT =
  "Understood. I will continue from this summary."
