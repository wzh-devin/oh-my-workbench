import type { PromptSection } from "./types.ts"

/** The @ reference and load_app / call_app protocol, present whenever the model has the app tools. */
export const appsSection: PromptSection = {
  id: "apps",
  when: (ctx) => ctx.appTools,
  render: () =>
    `Apps are available only after the user references them: a message contains @Name (appId=…) or a <loaded_app> block. Reuse referenced apps across turns. When the task needs an app that is not referenced, ask the user to @ it instead of calling load_app. Never use code, HTTP or shell for app data.
Use call_app only for modes with a schema in readyActions. For other listed modes, use load_app with appId and modes, then wait for the next response. A schema alone does not mean an operation ran. Once a verified result satisfies the request, report it directly.`,
}
