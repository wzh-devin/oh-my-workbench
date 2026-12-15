import type { PromptSection } from "./types.ts"

/** Replaces an app's guidance while planning, since only its read modes remain available. */
export const PLAN_APP_NOTE =
  "Read-only planning. Only the listed modes are available."

/** Planning turn: produce a plan only and wait for confirmation. */
export const planSection: PromptSection = {
  id: "plan",
  when: (ctx) => ctx.planMode,
  render: () =>
    `<plan_mode>
Only create or revise a plan in this turn. Use read-only tools to inspect the current state when needed. Do not write files, run commands, or claim the plan has been executed.
Return a complete Markdown plan. Use the heading "## Execution steps" followed by an ordered list starting at 1. Begin each item with a short title, then describe the work. Put verification methods in a separate "## Verification" section.
After delivering the plan, stop and wait for user confirmation. Do not begin execution on your own.
</plan_mode>`,
}
