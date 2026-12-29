import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { loadTodos, useTodos } from "../model/store"

/** 导航数据就绪后再展示任务区，加载失败时提供原地重试。 */
export function TodoState({ children }: { children: ReactNode }) {
  const { status, error } = useTodos()
  if (status === "loading")
    return (
      <div
        role="status"
        aria-label="正在读取待办"
        className="flex flex-col gap-4 p-4"
      >
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  if (status === "error")
    return (
      <div
        role="alert"
        className="flex flex-1 flex-col items-center justify-center gap-3 text-sm"
      >
        {error}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void loadTodos()}
        >
          重新加载待办
        </Button>
      </div>
    )
  return children
}
