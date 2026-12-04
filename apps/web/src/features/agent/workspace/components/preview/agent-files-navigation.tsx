import { useState, type ReactNode } from "react"
import { SearchIcon, XIcon } from "lucide-react"
import { SidePanel } from "@/components/shared/side-panel"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { AgentFileTree } from "./agent-file-tree"
import type { FileTreeEntry } from "../../model/file-tree"

const fileTreeWidth = () => 208

/** 文件树是可折叠侧栏，内容宽度保持固定以免开合时反复排版。 */
export function AgentFilesPane({
  open,
  mobile,
  label,
  children,
}: {
  open: boolean
  mobile: boolean
  label: string
  children: ReactNode
}) {
  if (mobile)
    return open ? (
      <aside
        aria-label={label}
        className="flex min-h-0 min-w-0 flex-1 animate-in flex-col gap-3 p-3 duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none"
      >
        {children}
      </aside>
    ) : null
  return (
    <SidePanel
      label={label}
      open={open}
      initialWidth={fileTreeWidth}
      minWidth={180}
      minMainWidth={260}
      resizeLabel="调整文件树宽度"
      className={open ? "border-l" : undefined}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">{children}</div>
    </SidePanel>
  )
}

/** 文件查看与Diff复用筛选、树行和键盘交互，筛选不会切换当前文件。 */
export function AgentFilesNavigation({
  files,
  selectedPath,
  onSelect,
  label,
  loading = false,
  error = "",
  onRetry,
}: {
  files: FileTreeEntry[]
  selectedPath?: string
  onSelect: (path: string) => void
  label: string
  loading?: boolean
  error?: string
  onRetry?: () => void
}) {
  const [query, setQuery] = useState("")
  const filtered = files.filter((file) =>
    file.path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  )
  return (
    <>
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          aria-label="筛选文件"
          placeholder="筛选文件…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <InputGroupAddon align="inline-end">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="清除文件筛选"
              onClick={() => setQuery("")}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </InputGroupAddon>
        )}
      </InputGroup>
      <span role="status" className="text-xs text-muted-foreground">
        {loading ? "正在加载文件…" : `${label}（${filtered.length}）`}
      </span>
      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !files.length ? (
          <div
            role="status"
            aria-label="正在加载文件列表"
            className="flex flex-col gap-2"
          >
            <Skeleton className="h-6 w-4/5 motion-reduce:animate-none" />
            <Skeleton className="h-6 w-3/5 motion-reduce:animate-none" />
            <Skeleton className="h-6 w-2/3 motion-reduce:animate-none" />
          </div>
        ) : error && !files.length ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-2 text-sm text-destructive"
          >
            <p>{error}</p>
            {onRetry && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
              >
                重试
              </Button>
            )}
          </div>
        ) : filtered.length ? (
          <AgentFileTree
            key={query}
            files={filtered}
            selectedPath={selectedPath}
            onSelect={onSelect}
            label={label}
          />
        ) : (
          <div className="flex flex-col gap-3 text-sm text-muted-foreground">
            <p>{query ? "没有匹配的文件" : "暂无文件"}</p>
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setQuery("")}
              >
                清除筛选
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  )
}
