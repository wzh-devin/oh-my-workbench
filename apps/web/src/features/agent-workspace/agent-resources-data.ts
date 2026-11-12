import { parseDiffFromFile, type FileContents } from "@pierre/diffs"
import { DEMO_CONTENT } from "./agent-demo"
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

/** 看板汇总和文件导航共用Pierre统计，避免维护两套增删算法。 */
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

/** 按来历划分引用、产出及已应用代码变更，不根据文件后缀猜测类别。 */
export const getAgentResources = (session: AgentSession) => {
  const sourceMap = new Map<string, AgentSource>()
  const repositoryMap = new Map<string, AgentRepositoryChanges>()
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
  for (const message of session.messages) {
    const run = message.demo
    if (!run) continue
    const phase = run.phase === "stopped" ? run.previousPhase : run.phase
    if (phase && !["planning", "reading"].includes(phase)) {
      for (const source of DEMO_CONTENT[run.scenario].sources) {
        sourceMap.set(source.href, {
          ...source,
          kind: source.kind === "web" ? "web" : "tool",
        })
      }
      if (run.scenario === "code") {
        const file = DEMO_CONTENT.code.fileChange.oldFile
        sourceMap.set(`read:${file.name}`, {
          kind: "file",
          reference: {
            id: `read:${file.name}`,
            kind: "file",
            name: file.name,
            content: file.contents,
          },
        })
      }
    }
    if (run.scenario !== "code" || !run.changesApplied) continue
    const { repository } = DEMO_CONTENT.code
    const group = repositoryMap.get(repository.path) ?? {
      name: repository.name,
      path: repository.path,
      files: [],
      additions: 0,
      deletions: 0,
    }
    for (const fileChange of repository.files) {
      const index = group.files.findIndex(
        (file) => file.newFile.name === fileChange.newFile.name
      )
      if (index === -1) group.files.push(fileChange)
      else group.files[index] = fileChange
    }
    repositoryMap.set(repository.path, group)
  }
  for (const repository of repositoryMap.values()) {
    for (const file of repository.files) {
      const stats = getFileChangeStats(file)
      repository.additions += stats.additions
      repository.deletions += stats.deletions
    }
  }
  return {
    sources: [...sourceMap.values()],
    outputs: session.document ? [session.document] : [],
    repositories: [...repositoryMap.values()],
  }
}

/** 文件导航收集当前会话的已知快照，产出仍指向会话文档，不扫描磁盘。 */
export const getPreviewFiles = (session: AgentSession) => {
  const { sources, outputs, repositories } = getAgentResources(session)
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
      files.set(path, {
        path,
        reference: {
          id: `file:${path}`,
          kind: "file",
          name: path,
          content: file.newFile.contents || file.oldFile.contents,
        },
        ...getFileChangeStats(file),
      })
    }
  }
  for (const output of outputs) {
    const path = output.path ?? output.name
    files.set(path, { path, reference: null })
  }
  return [...files.values()]
}
