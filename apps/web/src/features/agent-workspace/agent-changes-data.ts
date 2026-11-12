import {
  getFileChangeStats,
  type AgentRepositoryChanges,
} from "./agent-resources-data"

/** 文件详情与导航从同一组快照派生，筛选只影响导航列表。 */
export const getChangedFiles = (files: AgentRepositoryChanges["files"]) =>
  files.map((file) => ({
    ...file,
    path: file.newFile.name.replaceAll("\\", "/"),
    ...getFileChangeStats(file),
  }))
