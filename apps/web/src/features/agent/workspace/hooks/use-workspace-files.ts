import { useCallback, useEffect, useState } from "react"
import { workspaceApi } from "../api/workspace-api"
import type { FileTreeEntry } from "../model/file-tree"

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".turbo",
  "dist",
  "build",
  "__pycache__",
  ".venv",
  "venv",
])
const MAX_DEPTH = 6
const MAX_DIRS = 60
const MAX_FILES = 400

/** 按广度优先受控遍历工作区文件树，过滤常见依赖/构建目录并限制遍历上限。 */
async function collectWorkspaceFiles(
  workspaceId: string,
  signal: AbortSignal
): Promise<FileTreeEntry[]> {
  const files: FileTreeEntry[] = []
  const queue: { path: string; depth: number }[] = [{ path: "", depth: 0 }]
  let visitedDirs = 0

  while (
    queue.length > 0 &&
    visitedDirs < MAX_DIRS &&
    files.length < MAX_FILES
  ) {
    if (signal.aborted) return files
    const current = queue.shift()!
    visitedDirs += 1

    const entries = await workspaceApi.listTree(
      workspaceId,
      current.path,
      signal
    )
    for (const entry of entries) {
      if (files.length >= MAX_FILES) break
      const normalizedPath = entry.path
        .replaceAll("\\", "/")
        .replace(/^\/+/, "")
      if (!normalizedPath) continue
      if (entry.isDir) {
        if (current.depth < MAX_DEPTH && !IGNORED_DIRS.has(entry.name)) {
          queue.push({ path: normalizedPath, depth: current.depth + 1 })
        }
      } else {
        files.push({ path: normalizedPath })
      }
    }
  }

  return files
}

/** 按需拉取当前工作区的真实文件列表，供右侧文件导航树展示与切换预览。 */
export function useWorkspaceFiles(
  workspaceId: string | undefined,
  enabled: boolean
) {
  const [files, setFiles] = useState<FileTreeEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [reloadTick, setReloadTick] = useState(0)

  const retry = useCallback(() => {
    setReloadTick((value) => value + 1)
  }, [])

  useEffect(() => {
    if (!enabled || !workspaceId) {
      setFiles([])
      setLoading(false)
      setError("")
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError("")
    collectWorkspaceFiles(workspaceId, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return
        setFiles(items)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setError(
          cause instanceof Error ? cause.message : "加载工作区文件失败，请重试"
        )
        setLoading(false)
      })
    return () => controller.abort()
  }, [workspaceId, enabled, reloadTick])

  return { files, loading, error, retry }
}
