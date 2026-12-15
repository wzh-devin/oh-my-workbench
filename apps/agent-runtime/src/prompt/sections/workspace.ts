import type { PromptSection } from "./types.ts"

/** Project file and command guidance, sent only once workspace tools are visible. */
export const workspaceSection: PromptSection = {
  id: "workspace",
  when: (ctx) => ctx.workspaceReady,
  render: () =>
    `Inspect before editing. Preserve existing work. Search for paths, read relevant ranges and retain versions. Use apply_patch for focused edits, write_file for new files or explicit replacements. Check partial failures before retrying. Recursive deletion applies to the whole batch. Use job to monitor commands. Start persistent services in the foreground with serviceName and verify readiness. Verify changes. Link confirmed relative files as [Source](src/main.ts#L12), URL-encoding spaces and special characters.`,
}
