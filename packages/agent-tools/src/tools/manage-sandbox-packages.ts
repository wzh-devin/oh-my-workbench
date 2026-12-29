import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import {
  APPROVAL_MODE,
  PACKAGE_ACTION,
  PACKAGE_MANAGER,
  PACKAGE_SCOPE,
  WORKSPACE_TOOL_NAME,
  type ApprovalMode,
} from "../enums.ts"
import type { SandboxExecutor } from "../execution/sandbox-exec.ts"
import type { ApprovalRequester } from "../policy/approval.ts"

const schema = Type.Object(
  {
    action: Type.Union([
      Type.Literal(PACKAGE_ACTION.SCAN),
      Type.Literal(PACKAGE_ACTION.VERSIONS),
      Type.Literal(PACKAGE_ACTION.INSTALL),
    ]),
    reason: Type.Optional(
      Type.String({
        description: "Briefly explain why the task requires this installation.",
        maxLength: 300,
      })
    ),
    project: Type.Optional(
      Type.String({
        description: "Existing relative directory. Omit for workspace root.",
      })
    ),
    manager: Type.Optional(
      Type.Union([
        Type.Literal(PACKAGE_MANAGER.MISE),
        Type.Literal(PACKAGE_MANAGER.APT),
        Type.Literal(PACKAGE_MANAGER.NPM),
        Type.Literal(PACKAGE_MANAGER.PIP),
      ])
    ),
    name: Type.Optional(
      Type.String({
        description:
          "Registry name, e.g. node, java, maven, pandas. Optional filter for scan.",
      })
    ),
    version: Type.Optional(
      Type.String({
        description:
          "Exact release for install. Optional version prefix for versions, e.g. 22.",
      })
    ),
  },
  { additionalProperties: false }
)

/** Reuse installed packages without prompting. Ask only when a real mutation is needed. */
export function manageSandboxPackages(
  executor: SandboxExecutor,
  mode: ApprovalMode,
  approve?: ApprovalRequester
): AgentTool<typeof schema> {
  return {
    name: WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES,
    label: "管理沙箱工具与依赖",
    parameters: schema,
    executionMode: "sequential",
    description:
      "Scan first and reuse compatible tools. Use versions with manager and name to find an exact release, then install only what this task requires. Runtimes are optional: use mise for node (includes npm), python (includes pip), java and other workspace tools. Install the runtime before querying or installing npm or pip packages. npm updates the project manifest without lifecycle scripts. pip uses the project .venv. Run commands in that directory. apt unpacks Debian CLI tools and dependencies into the workspace without root, services or setup scripts. For mise, active marks each scope's default. Workspace tools take precedence over shared tools and the image. For another installed version prepend its bin to PATH for that command and verify. Never bypass a refusal.",
    /** Check actual availability before requesting approval for an install. */
    async execute(toolCallId, params, signal) {
      const { action, manager, name, version, project } = params
      if (action === PACKAGE_ACTION.VERSIONS) {
        if (!manager || !name) throw new Error("请提供包管理器和软件包名称")
        const { versions } = await executor.packages(
          { action, manager, name, project },
          false,
          false,
          signal
        )
        // Filter before truncating so older runtime releases remain discoverable.
        const releases = version
          ? versions?.filter((release) => release.startsWith(version))
          : versions
        if (!releases?.length) throw new Error("未查到匹配的软件包版本")
        const details = { name, versions: releases.slice(0, 80) }
        return {
          content: [{ type: "text", text: JSON.stringify(details) }],
          details,
        }
      }
      const install = action === PACKAGE_ACTION.INSTALL
      if (install && (!name || !version || !manager))
        throw new Error("请指定包管理器、包名和完整版本")
      const request = install
        ? {
            action,
            manager,
            name,
            version,
            project,
            scope:
              manager === PACKAGE_MANAGER.MISE ||
              manager === PACKAGE_MANAGER.APT
                ? PACKAGE_SCOPE.WORKSPACE
                : PACKAGE_SCOPE.PROJECT,
          }
        : { action, project }
      // The model cannot supply an approval flag or override the chosen installation scope.
      const ask = mode !== APPROVAL_MODE.FULL
      let result = await executor.packages(request, ask, false, signal)
      if (result.needsApproval) {
        if (!approve) throw new Error("安装需要确认，当前审批通道不可用")
        const decision = await approve(
          {
            toolCallId,
            toolName: WORKSPACE_TOOL_NAME.MANAGE_SANDBOX_PACKAGES,
            argsJson: JSON.stringify({ ...request, reason: params.reason }),
          },
          signal
        )
        if (!decision.approved)
          throw new Error(decision.reason || "用户已拒绝安装")
        signal?.throwIfAborted()
        result = await executor.packages(request, ask, true, signal)
      }
      /** PyPI treats runs of dots, hyphens and underscores as equivalent. */
      const registryName = (value: string) =>
        manager === PACKAGE_MANAGER.PIP
          ? value.toLowerCase().replace(/[-_.]+/g, "-")
          : value.toLowerCase()
      const matches = result.items.filter(
        (item) =>
          (!manager || item.manager === manager) &&
          (!name || registryName(item.name).includes(registryName(name))) &&
          (!version ||
            item.version === version ||
            item.version.startsWith(version + "+"))
      )
      const details = {
        outcome: result.outcome,
        items: matches.slice(0, 80),
        total: matches.length,
      }
      const prefix = install
        ? (result.outcome === PACKAGE_ACTION.REUSE ? "已复用" : "已安装") +
          " " +
          name +
          " " +
          version +
          "\n"
        : ""
      return {
        content: [{ type: "text", text: prefix + JSON.stringify(details) }],
        details,
      }
    },
  }
}
