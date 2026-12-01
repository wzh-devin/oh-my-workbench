import { parseDiffFromFile, type FileContents } from "@pierre/diffs"
import type { AgentReference, AgentSession } from "./agent-state"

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
  repositories: AgentRepositoryChanges[] = []
) => {
  const sourceMap = new Map<string, AgentSource>()
  for (const reference of [
    ...session.references,
    ...session.messages.flatMap((message) => message.references),
  ]) {
    if (reference.kind === "file")
      sourceMap.set(reference.id, { kind: "file", reference })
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
