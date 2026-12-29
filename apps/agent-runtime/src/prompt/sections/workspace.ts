import { WORKSPACE_TOOL_NAME } from "@workbench/agent-tools/enums"
import type { PromptSection } from "./types.ts"

/** Project file and command guidance, sent only once workspace tools are visible. */
export const workspaceSection: PromptSection = {
  id: "workspace",
  when: (ctx) => ctx.workspaceReady,
  render: (ctx) =>
    ctx.planMode
      ? "Use read-only workspace tools to inspect existing files and project requirements. Include any required environment changes in the plan."
      : `Inspect before editing. Preserve existing work. Search for paths, read relevant ranges and retain versions. Use apply_patch for focused edits, write_file for new files or explicit replacements. Check partial failures before retrying. Recursive deletion applies to the whole batch. Do not assume any runtime is preinstalled. Inspect project requirements, then use ${WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES} to scan and reuse compatible versions. Query versions and install only missing tools for the current task, runtimes before project dependencies. Verify the resolved commands. Explain the need for each installation in reason. Never retry a refused installation in a shell. Mention newly installed and reused tools in your task summary when relevant. Use job to monitor commands. Start persistent services in the foreground with serviceName and verify readiness. Verify changes. Link confirmed relative files as [Source](src/main.ts#L12), URL-encoding spaces and special characters.`,
}
