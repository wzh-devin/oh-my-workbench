import { Type, validateToolArguments, type Tool } from "@mariozechner/pi-ai"
import type { AgentTool } from "@mariozechner/pi-agent-core"
import { APP_FAILURE, APP_TOOL, type AppFailure } from "./enums.ts"

type AppToolDefinition = {
  name: string
  appMode: string
  description: string
  parametersJson: string
  onLoad: boolean
  preload: boolean
  readOnly: boolean
}

type AppManifest = {
  appId: string
  instructions: string
  tools: AppToolDefinition[]
}

export type AppToolConnection = {
  manifests: AppManifest[]
  invoke: (
    toolCallId: string,
    appMode: string,
    argsJson: string,
    signal?: AbortSignal
  ) => Promise<{ modelData: string; receipt: string }>
}

// Cap schema output per load. Already disclosed modes remain usable throughout the conversation.
const MAX_MODES_PER_LOAD = 6

// These schemas are identical across apps, sessions and load states. App IDs stay in message content.
const loadParameters = Type.Object(
  {
    appId: Type.Optional(Type.String()),
    modes: Type.Optional(
      Type.Array(Type.String(), {
        minItems: 1,
        maxItems: MAX_MODES_PER_LOAD,
        uniqueItems: true,
      })
    ),
  },
  { additionalProperties: false }
)
const callParameters = Type.Object(
  {
    appMode: Type.String(),
    arguments: Type.Object({}, { additionalProperties: true }),
  },
  { additionalProperties: false }
)

/** Keep the provider's two tools constant. Only session references can disclose business operations. */
export function createAppTools(connection?: AppToolConnection) {
  const apps = new Map(connection?.manifests.map((app) => [app.appId, app]))
  // Keep the policy-filtered catalog distinct from modes the model can execute now.
  const catalog = new Map<
    string,
    { app: AppManifest; definition: AppToolDefinition }
  >()
  for (const app of apps.values()) {
    for (const definition of app.tools)
      catalog.set(definition.appMode, { app, definition })
  }
  // Bound unsolicited schemas across the entire run to the cost of one explicit load.
  const hints = new Map<string, { appId: string; modes: string[] }>()
  const disclosed = new Map<string, Tool>()
  const pending = new Map<string, Tool>()
  /** Failure reasons by tool call, read once when the call ends. */
  const failures = new Map<string, AppFailure>()

  /** Record why a call failed, then fail it with the message the model sees. */
  function fail(id: string, reason: AppFailure, message: string): never {
    failures.set(id, reason)
    throw new Error(message)
  }

  /** Take the recorded reason of a failed call. A call Pi rejected before execution has none: its arguments failed the schema. */
  function failureReason(id: string): AppFailure {
    const reason = failures.get(id) ?? APP_FAILURE.INVALID_ARGUMENTS
    failures.delete(id)
    return reason
  }

  /** Project only catalog identifiers, including when Pi emits a start event before validation. */
  function loadArgs(args: unknown) {
    if (
      !args ||
      typeof args !== "object" ||
      !("appId" in args) ||
      typeof args.appId !== "string"
    )
      return
    const app = apps.get(args.appId)
    if (!app) return
    const modes = "modes" in args ? args.modes : undefined
    if (modes === undefined) return { appId: app.appId }
    if (
      !Array.isArray(modes) ||
      !modes.length ||
      modes.length > MAX_MODES_PER_LOAD ||
      !modes.every((mode) => app.tools.some((tool) => tool.appMode === mode))
    )
      return
    return { appId: app.appId, modes: modes as string[] }
  }

  /** Stage schemas for the next request. Only the identifiers enter stored receipts. */
  function disclose(app: AppManifest, modes?: string[]) {
    const actions = []
    for (const definition of app.tools) {
      const { appMode, name, description } = definition
      const selected = modes
        ? modes.includes(appMode)
        : definition.onLoad || definition.preload
      if (!selected) continue
      const tool = disclosed.get(appMode) ??
        pending.get(appMode) ?? {
          name,
          description,
          parameters: JSON.parse(definition.parametersJson),
        }
      pending.set(appMode, tool)
      actions.push({ appMode, description, parameters: tool.parameters })
    }
    // Record the actual disclosure, including attachment-driven defaults, without storing schemas.
    const receipt = JSON.stringify({
      appId: app.appId,
      ...(actions.length > 0 && {
        modes: actions.map((action) => action.appMode),
      }),
    })
    return { actions, receipt }
  }

  /** Separate names that need a load from schemas already supplied in the conversation. */
  function directory(app: AppManifest) {
    return {
      instructions: app.instructions,
      requiresLoad: app.tools
        .map((tool) => tool.appMode)
        .filter((mode) => !disclosed.has(mode) && !pending.has(mode)),
    }
  }

  /** Restore explicit loads and read-only hints once, within the current policy. */
  function restore(receipt: string, fromHint = false) {
    const data = JSON.parse(receipt)
    const { appId, modes } = fromHint ? (data.hint ?? {}) : data
    const app = apps.get(appId)
    // A directory-only receipt must never pick up defaults from a later attachment.
    if (!app || !Array.isArray(modes)) return
    const fresh = modes.filter(
      (mode) =>
        !pending.has(mode) &&
        (!fromHint || catalog.get(mode)?.definition.readOnly)
    )
    if (!fresh.length) return
    // A plan can still use the read-only subset of a mixed read/write receipt.
    const { actions, receipt: argsJson } = disclose(app, fresh)
    if (actions.length)
      return {
        argsJson,
        output: JSON.stringify({
          appId,
          readyActions: actions,
          ...(fromHint && { executed: false }),
        }),
      }
  }

  /** Only a first mention in the current request may include transient attachment schemas. */
  function preload(appId: string, current = false) {
    const app = apps.get(appId)
    if (!app) return
    const modes = app.tools
      .filter((tool) => tool.preload || (current && tool.onLoad))
      .map((tool) => tool.appMode)
    const { actions } = disclose(app, modes)
    return `<loaded_app>${JSON.stringify({
      appId,
      ...directory(app),
      readyActions: actions,
    })}</loaded_app>`
  }

  /**
   * Disclose the modes a pending attachment enables (onLoad), for the current user message only.
   * Go sets onLoad only while a file waits for upload, so an upload needs no separate load_app request.
   * Modes already restored from history are skipped to avoid repeating their schemas.
   */
  function attachmentActions() {
    const blocks = []
    for (const app of apps.values()) {
      const modes = app.tools
        .filter((tool) => tool.onLoad && !pending.has(tool.appMode))
        .map((tool) => tool.appMode)
      if (!modes.length) continue
      const { actions } = disclose(app, modes)
      blocks.push(
        `<loaded_app>${JSON.stringify({ appId: app.appId, readyActions: actions })}</loaded_app>`
      )
    }
    return blocks.length ? blocks.join("\n") : undefined
  }

  /** Freeze the visible modes at each provider request so a sibling call cannot anticipate a load. */
  function beginRequest() {
    for (const [mode, tool] of pending) disclosed.set(mode, tool)
    pending.clear()
  }

  const load: AgentTool<typeof loadParameters> = {
    name: APP_TOOL.LOAD,
    label: APP_TOOL.LOAD_MODE,
    description:
      "Pass appId and modes from requiresLoad to get their schemas. Wait for the result before calling. Omit modes for the directory. {} lists referenced apps.",
    parameters: loadParameters,
    executionMode: "sequential",
    /** Return the directory or selected definitions as tool content, with an identifier-only receipt. */
    async execute(id, args) {
      if (Object.keys(args).length === 0) {
        return {
          content: [
            { type: "text", text: JSON.stringify({ apps: [...apps.keys()] }) },
          ],
          details: { receipt: "{}" },
        }
      }
      const request = loadArgs(args)
      if (!request) {
        // A referenced app with wrong modes is an argument error; any other appId was never referenced.
        if (args.appId && apps.has(args.appId))
          fail(
            id,
            APP_FAILURE.INVALID_ARGUMENTS,
            "Unknown modes for this app. Load the app without modes to list them."
          )
        fail(
          id,
          APP_FAILURE.UNKNOWN_APP,
          "This app is not referenced in the conversation. Ask the user to @ it."
        )
      }
      const app = apps.get(request.appId)!
      const { actions, receipt } = disclose(app, request.modes)
      const result = {
        appId: app.appId,
        ...(!request.modes && directory(app)),
        readyActions: actions,
      }
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        details: { receipt },
      }
    },
  }

  const call: AgentTool<typeof callParameters> = {
    name: APP_TOOL.CALL,
    label: APP_TOOL.CALL,
    description:
      "Run an appMode only after receiving its schema in readyActions. Later schemas override earlier requiresLoad lists. Use arguments: {} for no inputs.",
    parameters: callParameters,
    executionMode: "sequential",
    /** Validate the inner arguments against the disclosed schema before calling the Go policy boundary. */
    async execute(id, args, signal) {
      const { appMode, arguments: input } = args
      const entry = catalog.get(appMode)
      if (!entry || !connection)
        fail(
          id,
          APP_FAILURE.UNKNOWN_MODE,
          "Operation unavailable. Use only modes listed for referenced apps. Ask the user to @ the app if missing."
        )
      const tool = disclosed.get(appMode)
      if (!tool) {
        const { app, definition } = entry
        const request = { appId: app.appId, modes: [appMode] }
        // Never execute guessed arguments. Even a sibling load becomes usable only on the next model request.
        if (pending.has(appMode))
          fail(
            id,
            APP_FAILURE.NOT_LOADED,
            "Not executed. Read the schema already supplied in this response before calling in the next response."
          )
        if (definition.readOnly && hints.size < MAX_MODES_PER_LOAD) {
          hints.set(id, request)
          const { actions } = disclose(app, request.modes)
          fail(
            id,
            APP_FAILURE.NOT_LOADED,
            JSON.stringify({
              executed: false,
              appId: app.appId,
              readyActions: actions,
              next: "Use this schema to call the read operation in your next response if still needed.",
            })
          )
        }
        fail(
          id,
          APP_FAILURE.NOT_LOADED,
          JSON.stringify({
            executed: false,
            load_app: request,
            next: "Call load_app with these parameters, wait for the schema, then call separately.",
          })
        )
      }
      let values: unknown
      try {
        values = validateToolArguments(tool, {
          type: "toolCall",
          id,
          name: tool.name,
          arguments: input,
        })
      } catch (error) {
        fail(
          id,
          APP_FAILURE.INVALID_ARGUMENTS,
          error instanceof Error ? error.message : String(error)
        )
      }
      let reply: Awaited<ReturnType<AppToolConnection["invoke"]>>
      try {
        reply = await connection.invoke(
          id,
          appMode,
          JSON.stringify(values),
          signal
        )
      } catch (error) {
        fail(
          id,
          signal?.aborted ? APP_FAILURE.CANCELLED : APP_FAILURE.APP_ERROR,
          error instanceof Error ? error.message : String(error)
        )
      }
      const { modelData, receipt } = reply
      return {
        content: [{ type: "text", text: modelData }],
        details: { receipt },
      }
    },
  }
  return {
    load,
    call,
    loadArgs,
    restore,
    preload,
    attachmentActions,
    beginRequest,
    catalog,
    hints,
    disclosed,
    failureReason,
  }
}
