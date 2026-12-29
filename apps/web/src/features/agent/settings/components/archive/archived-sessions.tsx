import { useViewMotion } from "@workbench/ui/use-view-motion"
import { useState } from "react"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatDateTime } from "@/lib/format-date-time"
import { useAuth } from "@/features/auth/hooks/auth-context"
import { composerPreferencesKey } from "@/features/agent/workspace/model/agent-state"
import {
  chatApi,
  type SessionSummary,
} from "@/features/agent/workspace/api/chat-api"
import { useSessionHistory } from "@/features/agent/workspace/hooks/use-session-history"
import { ArchivedWorkspaces } from "./archived-workspaces"

/** Agent 设置中的归档桶：统一管理已归档会话与已归档工作区，支持恢复或二次确认后永久删除。 */
export function ArchivedSessions() {
  const [tab, setTab] = useState("sessions")
  const panel = useViewMotion(tab)
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(String(value))}
      className="gap-4"
    >
      <TabsList>
        <TabsTrigger value="sessions">会话</TabsTrigger>
        <TabsTrigger value="workspaces">工作区</TabsTrigger>
      </TabsList>
      <TabsContent
        ref={tab === "sessions" ? panel : undefined}
        value="sessions"
      >
        <ArchivedSessionsPanel />
      </TabsContent>
      <TabsContent
        ref={tab === "workspaces" ? panel : undefined}
        value="workspaces"
      >
        <ArchivedWorkspaces />
      </TabsContent>
    </Tabs>
  )
}

/** 管理已归档的会话及其本机偏好。 */
function ArchivedSessionsPanel() {
  const { user } = useAuth()
  const archived = useSessionHistory({ archived: true })
  const [search, setSearch] = useState("")
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [deletingSession, setDeletingSession] = useState<SessionSummary | null>(
    null
  )
  const [deleting, setDeleting] = useState(false)

  const keyword = search.trim().toLocaleLowerCase()
  const items = archived.sessions.filter((session) =>
    session.title.toLocaleLowerCase().includes(keyword)
  )

  const handleRestore = async (session: SessionSummary) => {
    if (restoringId) return
    setRestoringId(session.id)
    const controller = new AbortController()
    try {
      await chatApi.restore(session.id, controller.signal)
      archived.removeLocal(session.id)
      toast.success(`已恢复“${session.title}”`)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "恢复失败，请重试")
    } finally {
      setRestoringId(null)
    }
  }

  /** 仅在永久删除成功后清理偏好，归档和恢复保留原选择。 */
  const handlePermanentDelete = async (session: SessionSummary) => {
    if (deleting) return
    setDeleting(true)
    const controller = new AbortController()
    try {
      await chatApi.remove(session.id, controller.signal)
      if (user) {
        try {
          localStorage.removeItem(composerPreferencesKey(user.id, session.id))
        } catch {
          toast.warning("未能清理此会话的本机偏好")
        }
      }
      archived.removeLocal(session.id)
      toast.success(`已永久删除“${session.title}”`)
      setDeletingSession(null)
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
            aria-label="搜索归档会话"
            placeholder="搜索归档会话…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-8"
          />
        </div>
        {archived.sessions.length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            共 {archived.sessions.length} 条
          </span>
        )}
      </div>

      <Card size="sm">
        <CardContent className="p-0">
          {archived.loading && !archived.sessions.length ? (
            <div
              role="status"
              aria-label="正在加载归档会话"
              className="flex flex-col gap-3 p-4"
            >
              <Skeleton className="h-10 w-full motion-reduce:animate-none" />
              <Skeleton className="h-10 w-full motion-reduce:animate-none" />
              <Skeleton className="h-10 w-3/4 motion-reduce:animate-none" />
            </div>
          ) : archived.error && !archived.sessions.length ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 px-4 py-10 text-center"
            >
              <p className="text-sm text-destructive">{archived.error}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={archived.retry}
              >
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
                {keyword ? "未找到匹配的归档会话" : "归档桶为空"}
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
            <ul className="divide-y divide-border" aria-label="归档会话列表">
              {items.map((session) => (
                <li
                  key={session.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium text-foreground">
                      {session.title}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      归档于 {formatDateTime(session.archivedAt)}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={restoringId === session.id}
                      onClick={() => void handleRestore(session)}
                    >
                      <ArchiveRestoreIcon aria-hidden="true" />
                      {restoringId === session.id ? "恢复中…" : "恢复"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeletingSession(session)}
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

      {archived.hasMore && !archived.loading && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={archived.loadMore}
          >
            加载更多
          </Button>
        </div>
      )}

      <AlertDialog
        open={Boolean(deletingSession)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeletingSession(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>永久删除会话？</AlertDialogTitle>
            <AlertDialogDescription>
              将永久删除“{deletingSession?.title}
              ”及其所有消息记录，删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault()
                if (deletingSession) void handlePermanentDelete(deletingSession)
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
