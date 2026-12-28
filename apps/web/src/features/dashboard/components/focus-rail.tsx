import { useState, type FormEvent } from "react"
import { Link } from "react-router"
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { EmptyState } from "@/features/workbench/components/components"

import type { useTaskIntegration } from "@/features/workbench/model/tasks"
import { SegmentBar } from "./stat-cards"

export type DashboardPendingTodo = {
  id: string
  version: number
  title: string
  listId: string | null
  dueDate: string | null
  listName: string
}

export type DashboardConnectionIssue = {
  id: string
  name: string
  source: string
  href: string
  kind: "mail" | "storage"
}

/** 右栏待办焦点卡片：支持就地快速录入待办与直接勾选完成。 */
export function FocusTodosCard({
  pending,
  totalPending,
  todayDay,
  status,
  tasks,
  onRetry,
  onOpenTodos,
}: {
  pending: DashboardPendingTodo[]
  totalPending: number
  todayDay: string
  status: "loading" | "ready" | "error"
  tasks: ReturnType<typeof useTaskIntegration>
  onRetry: () => void
  onOpenTodos: () => void
}) {
  const [draft, setDraft] = useState("")
  const [submitting, setSubmitting] = useState(false)

  const handleQuickAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const title = draft.trim()
    if (!title || submitting) return
    setSubmitting(true)
    try {
      const saved = await tasks.create({ title })
      if (saved) {
        setDraft("")
        toast.success("已添加到收集箱")
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Card size="sm" className="min-w-0">
      <CardHeader className="border-b">
        <CardTitle>今日焦点</CardTitle>
        <CardDescription className="text-xs tabular-nums">
          {status === "loading" ? "正在同步待办…" : `${totalPending} 项待完成`}
        </CardDescription>
        <CardAction>
          <Badge variant={totalPending === 0 ? "success-light" : "outline"}>
            {totalPending === 0 ? "已清空" : `待办 ${totalPending}`}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3">
        <form
          onSubmit={(event) => {
            void handleQuickAdd(event)
          }}
          className="flex items-center gap-2"
        >
          <Input
            aria-label="快速新建待办"
            placeholder="快速添加待办，按 Enter 保存…"
            value={draft}
            disabled={submitting || !tasks.canCreate}
            onChange={(event) => setDraft(event.target.value)}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            size="icon-sm"
            variant="outline"
            aria-label="添加待办"
            disabled={!tasks.canCreate || !draft.trim() || submitting}
          >
            {submitting ? (
              <Spinner aria-hidden="true" />
            ) : (
              <PlusIcon aria-hidden="true" />
            )}
          </Button>
        </form>

        {status === "loading" ? (
          <div
            className="flex flex-col gap-2.5"
            role="status"
            aria-label="正在读取待办"
          >
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : status === "error" ? (
          <EmptyState title="待办读取失败" action="重试" onAction={onRetry} />
        ) : pending.length === 0 ? (
          <EmptyState icon={CheckCircle2Icon} title="暂时没有待办事项" />
        ) : (
          <ScrollArea className="scroll-fade-y h-48">
            <div className="flex flex-col divide-y divide-border">
              {pending.map((todo) => {
                const isDueSoon =
                  Boolean(todo.dueDate) && todo.dueDate! <= todayDay
                return (
                  <div
                    key={todo.id}
                    className="flex min-w-0 items-start gap-2.5 py-2.5 first:pt-0 last:pb-0"
                  >
                    <Checkbox
                      className="mt-0.5"
                      aria-label={`完成：${todo.title}`}
                      checked={false}
                      disabled={
                        !tasks.canComplete || tasks.busy.includes(todo.id)
                      }
                      onCheckedChange={(done) => {
                        if (done) {
                          void tasks.complete(todo, true)
                        }
                      }}
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <Link
                        to={tasks.href(todo.id)}
                        className="truncate text-sm font-normal text-foreground underline-offset-4 hover:underline"
                        title={todo.title}
                      >
                        {todo.title}
                      </Link>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="truncate">{todo.listName}</span>
                        {todo.dueDate ? (
                          isDueSoon ? (
                            <Badge variant="warning-light">
                              {todo.dueDate}
                            </Badge>
                          ) : (
                            <>
                              <span
                                aria-hidden="true"
                                className="size-1 shrink-0 rounded-full bg-muted-foreground/40"
                              />
                              <span className="tabular-nums">
                                {todo.dueDate}
                              </span>
                            </>
                          )
                        ) : null}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </ScrollArea>
        )}
      </CardContent>
      <CardFooter>
        <button
          type="button"
          onClick={onOpenTodos}
          className="group/action flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-full text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="truncate">管理全部待办</span>
          <ArrowRightIcon
            aria-hidden="true"
            className="size-4 shrink-0 transition-transform duration-150 group-hover/action:translate-x-0.5 motion-reduce:transition-none"
          />
        </button>
      </CardFooter>
    </Card>
  )
}

/** 右栏连接健康监控卡片：独立展示连接占比、异常明细与对应应用的配置入口。 */
export function ConnectionsHealthCard({
  healthy,
  total,
  issues,
  status,

  onRetryQuery,
}: {
  healthy: number
  total: number
  issues: DashboardConnectionIssue[]
  status: "loading" | "ready" | "error"

  onRetryQuery: () => void
}) {
  return (
    <Card size="sm" className="min-w-0">
      <CardHeader className="border-b">
        <CardTitle>连接健康</CardTitle>
        <CardDescription className="text-xs tabular-nums">
          {status === "loading"
            ? "正在检测连接…"
            : status === "error"
              ? "未能获取连接状态"
              : total === 0
                ? "暂无连接"
                : `${healthy}/${total} 个连接运行正常`}
        </CardDescription>
        <CardAction>
          {status === "loading" ? (
            <Skeleton className="h-5 w-16" />
          ) : issues.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onRetryQuery}
            >
              <RefreshCwIcon aria-hidden="true" />
              刷新
            </Button>
          ) : (
            status === "ready" &&
            total > 0 &&
            healthy === total && <Badge variant="success-light">全部正常</Badge>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {status === "loading" ? (
          <div
            className="flex flex-col gap-2.5"
            role="status"
            aria-label="正在检查连接状态"
          >
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : status === "error" ? (
          <EmptyState
            title="连接状态读取失败"
            action="重试"
            onAction={onRetryQuery}
          />
        ) : (
          <>
            {total > 0 && (
              <SegmentBar
                label="连接状态"
                segments={[
                  {
                    key: "ok",
                    label: "正常",
                    count: healthy,
                    tone: "bg-success",
                  },
                  {
                    key: "error",
                    label: "异常",
                    count: issues.length,
                    tone: "bg-destructive",
                  },
                ]}
              />
            )}
            {issues.length === 0 ? (
              <div className="flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
                {total > 0 && healthy === total && (
                  <CheckCircle2Icon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-success-foreground dark:text-success"
                  />
                )}
                <span>
                  {total === 0
                    ? "可在已启用的应用中配置连接"
                    : healthy === total
                      ? "所有已启用的连接均运行正常"
                      : "暂无连接异常"}
                </span>
              </div>
            ) : (
              <ScrollArea className="scroll-fade-y h-44">
                <div className="flex flex-col divide-y divide-border">
                  {issues.map((connection) => {
                    return (
                      <div
                        key={connection.id}
                        className="flex min-w-0 items-center gap-3 py-2.5 first:pt-0 last:pb-0"
                      >
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <Link
                              to={connection.href}
                              className="truncate text-sm font-medium text-foreground underline-offset-4 hover:underline"
                              title={connection.name}
                            >
                              {connection.name}
                            </Link>
                            <Badge variant="destructive-light">异常</Badge>
                          </div>
                          <span className="truncate text-xs text-muted-foreground">
                            {connection.source}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </ScrollArea>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
