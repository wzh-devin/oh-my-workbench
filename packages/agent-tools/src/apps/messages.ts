// Model-facing text of the app tools other than their descriptions: failure messages, follow-up hints and the
// <loaded_app> data block. Keep wording here so the protocol reads the same wherever a tool reports it.

/** Failure messages the model sees when an app tool rejects a call. */
export const APP_MESSAGE = {
  UNKNOWN_MODES:
    "Unknown modes for this app. Load the app without modes to list them.",
  APP_NOT_REFERENCED:
    "This app is not referenced in the conversation. Ask the user to @ it.",
  MODE_UNAVAILABLE:
    "Operation unavailable. Use only modes listed for referenced apps. Ask the user to @ the app if missing.",
  SCHEMA_IN_THIS_RESPONSE:
    "Not executed. Read the schema already supplied in this response before calling in the next response.",
} as const

/** The next step attached to a call that ran before its schema was disclosed. */
export const APP_NEXT_STEP = {
  USE_HINTED_SCHEMA:
    "Use this schema to call the read operation in your next response if still needed.",
  LOAD_FIRST:
    "Call load_app with these parameters, wait for the schema, then call separately.",
} as const

/** Wrap disclosed app data where the conversation first references the app or an attachment enables a mode. */
export function loadedAppBlock(data: object): string {
  return `<loaded_app>${JSON.stringify(data)}</loaded_app>`
}
