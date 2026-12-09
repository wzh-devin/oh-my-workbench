import { useCallback, useEffect, useState } from "react"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  FolderIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDateTime } from "@/lib/format-date-time"
import {
  workspaceApi,
  type WorkspaceSummary,
} from "@/features/agent/workspace/api/workspace-api"
import { useAgentWorkspace } from "@/features/agent/workspace/hooks/agent-provider"

/** Agent 归档桶中的工作区面板：支持恢复已归档工作区，或二次确认后永久删除工作区及其文件。 */
export function ArchivedWorkspaces() {
  const { restoreWorkspace } = useAgentWorkspace()
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [deletingWorkspace, setDeletingWorkspace] =
    useState<WorkspaceSummary | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)

  const retry = useCallback(() => {
    setReloadTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError("")
    workspaceApi
      .list(controller.signal, true)
      .then((items) => {
        if (controller.signal.aborted) return
        setWorkspaces(items)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setError(
          cause instanceof Error ? cause.message : "加载归档工作区失败，请重试"
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reloadTick])

  const keyword = search.trim().toLocaleLowerCase()
  const items = workspaces.filter((workspace) =>
    workspace.name.toLocaleLowerCase().includes(keyword)
  )

  const handleRestore = async (workspace: WorkspaceSummary) => {
    if (restoringId) return
    setRestoringId(workspace.id)
    try {
      const restored = await restoreWorkspace(workspace.id, workspace.version)
      if (!restored) return
      setWorkspaces((current) =>
        current.filter((item) => item.id !== workspace.id)
      )
      toast.success(`已恢复工作区“${workspace.name}”`)
    } finally {
      setRestoringId(null)
    }
  }

  const handlePermanentDelete = async (workspace: WorkspaceSummary) => {
    if (deleting) return
    setDeleting(true)
    const controller = new AbortController()
    try {
      await workspaceApi.remove(
        workspace.id,
        workspace.version,
        controller.signal
      )
      setWorkspaces((current) =>
        current.filter((item) => item.id !== workspace.id)
      )
      toast.success(`已永久删除工作区“${workspace.name}”`)
      setDeletingWorkspace(null)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "删除失败，请重试")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="relative max-w-xs flex-1">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label="搜索归档工作区"
            placeholder="搜索归档工作区…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-8"
          />
        </div>
        {workspaces.length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            共 {workspaces.length} 个
          </span>
        )}
      </div>

      <Card size="sm">
        <CardContent className="p-0">
          {loading && !workspaces.length ? (
            <div
              role="status"
              aria-label="正在加载归档工作区"
              className="flex flex-col gap-3 p-4"
            >
              <Skeleton className="h-10 w-full motion-reduce:animate-none" />
              <Skeleton className="h-10 w-full motion-reduce:animate-none" />
              <Skeleton className="h-10 w-3/4 motion-reduce:animate-none" />
            </div>
          ) : error && !workspaces.length ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 px-4 py-10 text-center"
            >
              <p className="text-sm text-destructive">{error}</p>
              <Button type="button" variant="outline" size="sm" onClick={retry}>
                重试
              </Button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
              <ArchiveIcon
                aria-hidden="true"
                className="size-5 text-muted-foreground"
              />
              <p className="text-sm font-medium text-foreground">
                {keyword ? "未找到匹配的归档工作区" : "暂无归档工作区"}
              </p>
              {keyword && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSearch("")}
                >
                  清除搜索
                </Button>
              )}
            </div>
          ) : (
            <ul
              className="divide-y divide-border"
              aria-label="归档工作区列表"
            >
              {items.map((workspace) => (
                <li
                  key={workspace.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <FolderIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {workspace.name}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        归档于 {formatDateTime(workspace.archivedAt)}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={restoringId === workspace.id}
                      onClick={() => void handleRestore(workspace)}
                    >
                      <ArchiveRestoreIcon aria-hidden="true" />
                      {restoringId === workspace.id ? "恢复中…" : "恢复"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeletingWorkspace(workspace)}
                    >
                      <Trash2Icon aria-hidden="true" />
                      永久删除
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <AlertDialog
        open={Boolean(deletingWorkspace)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeletingWorkspace(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>永久删除工作区？</AlertDialogTitle>
            <AlertDialogDescription>
              将永久删除工作区“{deletingWorkspace?.name}
              ”及其中的所有文件。关联会话会保留，可通过会话搜索找到。工作区删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault()
                if (deletingWorkspace)
                  void handlePermanentDelete(deletingWorkspace)
              }}
            >
              {deleting ? "删除中…" : "永久删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
