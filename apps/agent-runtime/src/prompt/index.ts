import { appsSection } from "./sections/apps.ts"
import { baseSection } from "./sections/base.ts"
import { executePlanSection } from "./sections/execute-plan.ts"
import { mcpSection } from "./sections/mcp.ts"
import { PLAN_APP_NOTE, planSection } from "./sections/plan.ts"
import { skillsSection } from "./sections/skills.ts"
import type { PromptContext, PromptSection } from "./sections/types.ts"
import { workspaceSection } from "./sections/workspace.ts"

export type { PromptContext } from "./sections/types.ts"
export { appStatusBlock } from "./sections/apps.ts"
export { appendApprovedPlanSteps } from "./blocks/approved-steps.ts"
export { summaryBlock } from "./blocks/summary.ts"
export { skillBlock } from "./blocks/skill.ts"
export { COMPACTION_PROMPT } from "./compaction.ts"

// Fixed order, most stable first so the provider can reuse the cached prefix: the skill and MCP lists change only
// with installs and grants, the workspace section appears mid-run, and the plan sections differ per run.
const SECTIONS: readonly PromptSection[] = [
  baseSection,
  appsSection,
  skillsSection,
  mcpSection,
  workspaceSection,
  planSection,
  executePlanSection,
]

/** Compose the system prompt from the sections this request enables, separated by one blank line. */
export function composeSystemPrompt(ctx: PromptContext): string {
  return SECTIONS.filter((section) => section.when(ctx))
    .map((section) => section.render(ctx))
    .join("\n\n")
}

/** Render a built-in app's guidance; planning replaces it, since it describes write modes that are not offered. */
export function appInstructions(
  instructions: string,
  planMode: boolean
): string {
  return planMode ? PLAN_APP_NOTE : instructions
}
