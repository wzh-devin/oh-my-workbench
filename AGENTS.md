# Project rules

These rules apply to the whole repository. Frontend rules for `apps/web/` live in [apps/web/AGENTS.md](apps/web/AGENTS.md).

## Working agreements

- Use a single agent by default. Use multiple agents only when the user explicitly requests them. Commit only after the user has reviewed the changes and explicitly requested a commit. Create a Git worktree only at the user's explicit request.
- Complete the requested change and preserve unrelated behavior. Consider the users, developers and agents affected by the change.

## Task framing

- When a request could describe different problems or missing domain terminology makes the scope unclear, read and follow [reframe](.agents/skills/reframe/SKILL.md).
- When the goal is clear but a complex task still needs an approach or measurable acceptance criteria, read and follow [sharpen](.agents/skills/sharpen/SKILL.md).

## Engineering standards

- **Design.** Follow the project architecture, language idioms and existing contracts. Choose the simplest design that meets the requirement. Use an established design pattern when it clarifies ownership, removes meaningful duplication or isolates a real source of change. Explain consequential trade-offs when they matter to a review.
- **Granularity.** Keep short, single-use operations in the flow where they are easiest to read. Extract a function only when it names a distinct responsibility, enables meaningful reuse or simplifies complex control flow. Do not add pass-through wrappers, one-call helpers of one or two lines, or chains of tiny functions and files that force readers to reconstruct one operation. This applies to the whole call chain, not only the function being edited.
- **Defensive code.** Validate external input at its trust boundary (HTTP input, external APIs, file and network I/O) and enforce invariants where the state is owned. Within that boundary, rely on guarantees already established. Handle actual I/O failures and supported compatibility cases. Do not:
  - re-check values that a constructor or caller already guarantees;
  - re-validate in services the fields the router already validated through DTO `binding` tags;
  - hide impossible states behind default values or empty results — return an error instead;
  - catch an error without handling it or propagating it;
  - add speculative fallbacks for cases the system does not support.
- **Comments.** Give each new or modified function a concise comment describing its responsibility or contract (Go: `// FuncName ...` doc comment; TypeScript: a one-line `/** ... */`). Comment critical logic where it appears, explaining the reason for an ordering constraint, invariant or non-obvious decision rather than restating the code. Update comments when behavior changes.
- **Changelog.** When a change affects user-visible behavior, add a one-line entry to the unreleased section of `CHANGELOG.md`, following [the changelog template](docs/.github/CHANGELOG_TEMPLATE.md).

## Code and tests

- Keep automated tests, helpers, mocks, fixtures and test-only scripts for each `apps/*` or `packages/*` project under its own `test/<module>/`. Keep them out of source directories and parallel `tests/` or `__tests__/` trees. Test Go via exported interfaces or HTTP endpoints. Preserve source layout and encapsulation. Test files stay local and out of Git. Business trial runs belong to product code.
- In handwritten code, use lowercase `snake_case` without a leading underscore for explicit import aliases, e.g. `agent_domain` or `agent_req`. Leave unaliased imports alone. Preserve Go's `_` side-effect import, generated output, and framework-required names for React Hooks, JSX components and React namespaces. Update all references when renaming an alias.
- Keep business enums and protocol constants in their owning module or package (e.g. `packages/agent-tools/src/enums.ts`, `apps/agent-runtime/src/runtime/types.ts`, `apps/api/internal/domain/<module>/*_enums.go` or the feature's `model/` directory). Reference named constants in business logic, schemas and branches. In TypeScript use `export const XXX = { UPPER_KEY: "lower_value" } as const` and derive the union type from its values for Node strip-types compatibility. Use uppercase keys at call sites and retain existing wire and storage values. Place shared enums in their owning shared package.

## Domain rules

- Populate the available-model list from the project's catalog or the provider's API. The underlying pi agent catalog is outside this contract. Verify each added `modelId` with an actual invocation.
- Reserve database `CHECK` constraints for basic numeric invariants such as `version > 0` or nonnegative sequence numbers. Validate role and status enums, text and JSONB structures in application code so adding an enum value needs no schema change.
- Sessions and chats use the current single-user workspace and existing `RequireSession` authentication. Account or tenant ownership, organization hierarchies and role-specific branches require an explicit request. Reuse the parsed login context.
- Let the router validate session and chat fields declared by DTO `binding` tags. Services may rely on that result and must respect the declared field formats.

## Project documentation

- The local `docs/` directory holds design, architecture, plans and cross-session progress. Keep it out of Git, including forced staging. If it is missing, ask the user for the task context. Use the [documentation index](docs/INDEX.md) to find references.
- Keep `CHANGELOG.md` at the root and tool-loaded skills in `.agents/skills/`.
- For model configuration or its Node runtime, start at the [current handoff](docs/MODEL_CONFIGURATION_PLAN.md#当前接续点) and the relevant task. Check the current source and user changes. Follow the [handoff rules](docs/MODEL_CONFIGURATION_PLAN.md#接续与记录规则) when recording a change. The agent owns scaffolding. Implement business logic only with explicit user authorization. Report placeholder interfaces and framework tests as scaffolding work.
