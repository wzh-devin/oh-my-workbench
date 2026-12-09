# Frontend rules

These rules apply to `apps/web/` in addition to the [project rules](../../AGENTS.md).

## Interface conventions

- Frontend source paths are relative to `apps/web/src/`. Run the ReUI/shadcn CLI from `apps/web/`.
- Reuse `RuleFilters` from `components/shared/rule-filters.tsx` for rule filters. Follow the view rule editor's style. Use the popover by default and `mode="inline"` in view forms. Pages supply `fields`, `query`, `onQueryChange` and necessary business copy. Evaluate compound rule trees directly to preserve nested AND/OR semantics.
- Remove redundant taglines, explanations and secondary labels. If that makes the interface unclear, improve its layout.
- Reuse existing transitions for expand/collapse and show/hide interactions. Preserve the approved appearance, avoid decorative backgrounds, honor reduced motion with a short fade or immediate change, and keep keyboard focus feedback immediate.
- Consult [DESIGN.md](../../docs/DESIGN.md) and the [ReUI skill](../../.agents/skills/reui/SKILL.md) for the UI decisions the task affects. Installed components, themes, approved appearance and component props define the design.

### Project scope for the ReUI workflow

This section defines the scope of the installer-managed rules below and the ReUI skill in this project.

- For a new screen or structural layout change, outline the layout and run the full design audit. Also run the full audit when the user requests one.
- For a local copy, style or behavior change, follow the existing layout. Verify the affected behavior and accessibility on the completed change, then rerun checks affected by any fixes. Report the relevant results.
- Apply the data-state rules below only to states the region can reach. Reuse an existing empty-state action and offer Retry when the failed operation can be retried.

<!-- BEGIN:reui-agent-rules -->
## ReUI design rules (every UI edit, follow-ups included)

This project uses an existing design system: ReUI on shadcn/ui. Keep its look. Generic frontend advice (vary fonts or themes, gradients, page-load or staggered reveals, "2-3 intentional motions", Framer Motion) does not apply here, and other design skills lose where they disagree.

1. Use installed components first (`components/ui`, `components/reui`): tables `data-grid`, filtering `filters`, boards `kanban`, modals `Dialog` or `AlertDialog`, toasts `sonner`. Never set height, radius, padding, shadow or motion on them; use `size`, `variant`, `spacing`.
2. Color: semantic tokens. State: `<Badge variant="success-light">` from `@/components/reui/badge` at default size, or Alert variants. Raw palette only for categorical identity, with its `dark:` pair.
3. Spacing: `gap-*` on the parent: `gap-1` to `gap-2` in a row, `gap-3` to `gap-4` between groups, `gap-6` to `gap-8` between sections. Type: `text-sm` body, `text-xs` meta, nothing smaller; never resize FrameTitle or CardTitle.
4. Motion: installed parts already animate; never retime them. Yours: hover `transition-colors`; reveal `duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]`; transform and opacity only; never `transition-all`, bounce, or a stagger on table rows or lists of 20+; at most 1 entrance per view; `MotionConfig reducedMotion="user"` plus `motion-reduce:`.
5. Every data region: empty state with an action, `Skeleton` loading, inline error with Retry.
6. Before UI code, write the plan from `<项目根目录>/.agents/skills/reui/SKILL.md` in your reply. Before you finish, run its self-check on the files you changed and fix every hit (2 rounds at most). Full rules: `<项目根目录>/.agents/skills/reui/SKILL.md`. If that folder is missing, call the `reui` MCP tool `get_agent_skill`.

Managed by the ReUI installer. Edits between the markers are replaced on the next run.
<!-- END:reui-agent-rules -->
