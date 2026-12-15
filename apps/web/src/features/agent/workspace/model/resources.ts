import { parseDiffFromFile, type FileContents } from "@pierre/diffs"
import type { AgentReference, AgentSession } from "./agent-state"
import type { ChatMessagePart } from "../api/chat-api"
import { workspaceApi } from "../api/workspace-api"

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i

/** 将服务端消息的结构化 file / page_reference 片段投影为聊天与资料卡片共用的附件引用列表。 */
export function projectMessageReferences(
  messageId: string,
  parts: readonly ChatMessagePart[],
  workspaceId?: string
): AgentReference[] {
  const refs: AgentReference[] = []
  parts.forEach((part, index) => {
    if (part.type === "file" && part.name) {
      const isImage =
        Boolean(part.mediaType?.startsWith("image/")) ||
        IMAGE_EXT_RE.test(part.name)
      const previewUrl =
        isImage && part.path && workspaceId
          ? workspaceApi.rawFileUrl(workspaceId, part.path)
          : undefined
      refs.push({
        id: `${messageId}:file:${index}`,
        kind: "file",
        name: part.name,
        content: part.text ?? "",
        mediaType: part.mediaType ?? (isImage ? "image/png" : undefined),
        previewUrl,
        workspacePath: part.path,
        size: part.size,
      })
    } else if (
      part.type === "page_reference" &&
      part.name &&
      part.href &&
      // Built-in apps link to their page; skills and MCP servers carry the server-set settings link.
      /^\/(?:(?:todos|mail|notes|assets|workflows)(?:[/?]|$)|agent\/settings\/plugins\?ext=)/.test(
        part.href
      )
    ) {
      refs.push({
        id: `${messageId}:page:${index}`,
        kind: "page",
        name: part.name,
        href: part.href,
      })
    }
  })
  return refs
}

type FileReference = Extract<AgentReference, { kind: "file" }>
export type AgentSource =
  | { kind: "file"; reference: FileReference }
  | { kind: "web" | "tool"; title: string; href: string }

export type AgentRepositoryChanges = {
  name: string
  path: string
  files: { oldFile: FileContents; newFile: FileContents }[]
  additions: number
  deletions: number
}

/** 看板汇总和文件导航共用 Pierre 统计，避免维护两套增删算法。 */
export const getFileChangeStats = (
  file: AgentRepositoryChanges["files"][number]
) =>
  parseDiffFromFile(file.oldFile, file.newFile).hunks.reduce(
    (total, hunk) => ({
      additions: total.additions + hunk.additionLines,
      deletions: total.deletions + hunk.deletionLines,
    }),
    { additions: 0, deletions: 0 }
  )

/** 按来历划分引用、产出及代码变更，不根据文件后缀猜测类别。 */
export const getAgentResources = (
  session: AgentSession,
  repositories: AgentRepositoryChanges[] = [],
  liveReferences: readonly AgentReference[] = []
) => {
  const sourceMap = new Map<string, AgentSource>()
  for (const reference of [
    ...session.references,
    ...session.messages.flatMap((message) => message.references),
    ...liveReferences,
  ]) {
    if (reference.kind === "file")
      sourceMap.set(reference.workspacePath ?? reference.id, {
        kind: "file",
        reference,
      })
    else
      sourceMap.set(reference.href, {
        kind: "tool",
        title: reference.name,
        href: reference.href,
      })
  }
  return {
    sources: [...sourceMap.values()],
    outputs: session.document ? [session.document] : [],
    repositories,
  }
}

/** 文件导航收集当前会话的已知快照，产出仍指向会话文档，不扫描磁盘。 */
export const getPreviewFiles = (
  session: AgentSession,
  repositories: AgentRepositoryChanges[] = []
) => {
  const { sources, outputs } = getAgentResources(session, repositories)
  const files = new Map<
    string,
    {
      path: string
      reference: FileReference | null
      additions?: number
      deletions?: number
    }
  >()
  for (const source of sources) {
    if (source.kind !== "file") continue
    const path = source.reference.name.replaceAll("\\", "/")
    files.set(path, { path, reference: source.reference })
  }
  for (const repository of repositories) {
    for (const file of repository.files) {
      const path = file.newFile.name.replaceAll("\\", "/")
      const stats = getFileChangeStats(file)
      files.set(path, {
        path,
        reference: {
          id: `change:${repository.path}:${path}`,
          kind: "file",
          name: file.newFile.name,
          content: file.newFile.contents,
        },
        ...stats,
      })
    }
  }
  for (const document of outputs) {
    const path = (document.path ?? document.name).replaceAll("\\", "/")
    files.set(path, { path, reference: null })
  }
  return [...files.values()]
}
