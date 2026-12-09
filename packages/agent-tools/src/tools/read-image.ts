import type { AgentTool } from "@mariozechner/pi-agent-core"
import { Type } from "@mariozechner/pi-ai"
import { WORKSPACE_TOOL_NAME } from "../enums.ts"
import type { WorkspaceStorageClient } from "../workspace/client.ts"

const schema = Type.Object(
  {
    path: Type.String({
      minLength: 1,
      maxLength: 1024,
      description: "Workspace-relative path to the image.",
    }),
  },
  { additionalProperties: false }
)

/** Returns workspace image pixels to the model and only metadata to chat history. */
export function readImage(
  storage: WorkspaceStorageClient
): AgentTool<typeof schema> {
  return {
    name: WORKSPACE_TOOL_NAME.READ_IMAGE,
    label: "读取图片",
    description:
      "View a PNG or JPEG workspace image, up to 4 MiB and 16 million pixels.",
    parameters: schema,
    executionMode: "parallel",
    async execute(_id, { path }, signal) {
      const { data, ...metadata } = await storage.readImage(path, signal)
      return {
        content: [
          { type: "text", text: JSON.stringify(metadata) },
          { type: "image", mimeType: metadata.mimeType, data },
        ],
        details: metadata,
      }
    },
  }
}
