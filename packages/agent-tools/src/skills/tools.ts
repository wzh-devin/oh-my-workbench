import { Type } from "@mariozechner/pi-ai"
import type { AgentTool } from "@mariozechner/pi-agent-core"
import {
  createFailures,
  type ActionInvoker,
  type FailCall,
} from "../actions.ts"
import { APP_FAILURE, SKILL_TOOL } from "../enums.ts"

/** An installed skill as the runtime holds it: instructions arrive already wrapped in its <skill> block. */
type SkillManifest = {
  skillId: string
  name: string
  description: string
  instructions: string
  files: string[]
  readMode: string
  referenced: boolean
}

export type SkillToolConnection = {
  skills: SkillManifest[]
  invoke: ActionInvoker
}

/** Failure messages the model sees when load_skill rejects a call. */
const SKILL_MESSAGE = {
  UNKNOWN_SKILL: "Unknown skill. Use an id from available_skills.",
  UNKNOWN_FILE: "Unknown file. Use a path from the files of this skill.",
} as const

const loadSkillParameters = Type.Object(
  { skill: Type.String(), path: Type.Optional(Type.String()) },
  { additionalProperties: false }
)

/** Offer load_skill over the installed skills: without path it returns the instructions, with path one bundled file. */
export function createSkillTools(connection: SkillToolConnection) {
  const skills = new Map(
    connection.skills.map((skill) => [skill.skillId, skill])
  )
  const failures = createFailures()
  const fail: FailCall = failures.fail

  /** The data a load returns and a later turn restores: the current instructions, whose block lists the readable files. */
  function loaded(skill: SkillManifest) {
    return JSON.stringify({
      skill: skill.skillId,
      name: skill.name,
      instructions: skill.instructions,
    })
  }

  /** Project arguments to their real shape with a known skill and file only, for the timeline and history. */
  function loadArgs(args: unknown) {
    if (!args || typeof args !== "object" || !("skill" in args)) return
    const skill =
      typeof args.skill === "string" ? skills.get(args.skill) : undefined
    if (!skill) return
    const path =
      "path" in args &&
      typeof args.path === "string" &&
      skill.files.includes(args.path)
        ? args.path
        : undefined
    return { skill: skill.skillId, ...(path && { path }) }
  }

  /** Re-render a load receipt with the skill's current instructions; a file read keeps its receipt and a removed skill drops it. */
  function restore(receipt: string) {
    const data = JSON.parse(receipt)
    if (typeof data.path === "string") return receipt
    const skill = skills.get(data.skill)
    return skill ? loaded(skill) : undefined
  }

  /** Disclose a skill where the user referenced it, so the turn needs no load. */
  function preload(skillId: string) {
    return skills.get(skillId)?.instructions
  }

  const load: AgentTool<typeof loadSkillParameters> = {
    name: SKILL_TOOL.LOAD,
    label: SKILL_TOOL.LOAD,
    description:
      "Load a skill by its id from available_skills. Pass path to read one of its files.",
    parameters: loadSkillParameters,
    executionMode: "sequential",
    /** Return the instructions, or read one bundled file through the Go policy boundary. */
    async execute(id, args, signal) {
      const skill = skills.get(args.skill)
      if (!skill) fail(id, APP_FAILURE.UNKNOWN_APP, SKILL_MESSAGE.UNKNOWN_SKILL)
      if (args.path === undefined)
        return {
          content: [{ type: "text", text: loaded(skill) }],
          details: { receipt: JSON.stringify({ skill: skill.skillId }) },
        }
      if (!skill.files.includes(args.path))
        fail(id, APP_FAILURE.INVALID_ARGUMENTS, SKILL_MESSAGE.UNKNOWN_FILE)
      let reply: Awaited<ReturnType<ActionInvoker>>
      try {
        reply = await connection.invoke(
          id,
          skill.readMode,
          JSON.stringify({ path: args.path }),
          signal
        )
      } catch (error) {
        fail(
          id,
          signal?.aborted ? APP_FAILURE.CANCELLED : APP_FAILURE.APP_ERROR,
          error instanceof Error ? error.message : String(error)
        )
      }
      return {
        content: [{ type: "text", text: reply.modelData }],
        details: {
          receipt: JSON.stringify({ skill: skill.skillId, path: args.path }),
        },
      }
    },
  }

  return {
    load,
    loadArgs,
    restore,
    preload,
    referenced: connection.skills
      .filter((skill) => skill.referenced)
      .map((skill) => skill.skillId),
    has: (skillId: string) => skills.has(skillId),
    failureReason: (id: string) =>
      failures.take(id, APP_FAILURE.INVALID_ARGUMENTS),
  }
}
