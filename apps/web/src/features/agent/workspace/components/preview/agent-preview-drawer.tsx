import { useLayoutEffect, useRef, type ReactNode } from "react"
import {
  FileDiffIcon,
  PanelRightCloseIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import type { AgentPreviewTab } from "../../model/preview-state"

/** 文件与变更共享页签抽屉，收起和关闭页签是不同操作。 */
export function AgentPreviewDrawer({
  tabs,
  activeId,
  documentName,
  onSelect,
  onCloseTab,
  onHide,
  children,
}: {
  tabs: AgentPreviewTab[]
  activeId: string
  documentName?: string
  onSelect: (id: string) => void
  onCloseTab: (id: string) => void
  onHide: () => void
  children: ReactNode
}) {
  const surface = useRef<HTMLDivElement>(null)
  const closing = useRef(false)
  useLayoutEffect(() => {
    const selected = surface.current?.querySelector<HTMLButtonElement>(
      '[role="tab"][aria-selected="true"]'
    )
    selected?.scrollIntoView({ block: "nearest", inline: "nearest" })
    if (!closing.current) return
    closing.current = false
    selected?.focus()
  }, [tabs, activeId])
  return (
    <div
      ref={surface}
      id="agent-preview"
      role="region"
      aria-label="文件抽屉"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <Tabs
        value={activeId}
        onValueChange={(value) => {
          if (typeof value === "string") onSelect(value)
        }}
        className="min-h-0 min-w-0 flex-1 gap-0"
      >
        <div className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-1 border-b px-2">
          <div className="flex h-full min-w-0 flex-1 [scrollbar-width:none] items-center overflow-x-auto overflow-y-hidden [&::-webkit-scrollbar]:hidden">
            <TabsList variant="line" aria-label="打开的文件">
              {tabs.map((tab) => {
                const name =
                  tab.kind === "changes"
                    ? "变更"
                    : tab.kind === "service"
                      ? tab.service.serviceName
                      : tab.kind === "file"
                        ? tab.reference.name
                        : (documentName ?? "文档")
                return (
                  <div
                    key={tab.id}
                    className="flex min-w-0 items-center gap-1"
                    onMouseDown={(event) => {
                      // 阻止中键按下触发浏览器自动滚动，交互对齐浏览器页签。
                      if (event.button === 1) event.preventDefault()
                    }}
                    onAuxClick={(event) => {
                      if (event.button !== 1) return
                      event.preventDefault()
                      closing.current = true
                      onCloseTab(tab.id)
                    }}
                  >
                    <TabsTrigger
                      value={tab.id}
                      title={name}
                      className="max-w-44 min-w-0"
                    >
                      {tab.kind === "changes" ? (
                        <FileDiffIcon aria-hidden="true" />
                      ) : tab.kind === "service" ? (
                        <TerminalIcon aria-hidden="true" />
                      ) : (
                        <FileTypeIcon file={{ name, type: "" }} />
                      )}
                      <span className="truncate">
                        {tab.kind === "service"
                          ? name
                          : name.split(/[/\\]/).pop()}
                      </span>
                    </TabsTrigger>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`关闭页签 ${name}`}
                      onClick={() => {
                        closing.current = true
                        onCloseTab(tab.id)
                      }}
                    >
                      <XIcon aria-hidden="true" />
                    </Button>
                  </div>
                )
              })}
            </TabsList>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="文件预览抽屉"
            title="收起预览"
            aria-expanded="true"
            aria-controls="agent-preview"
            onClick={onHide}
          >
            <PanelRightCloseIcon aria-hidden="true" />
          </Button>
        </div>
        {tabs.length > 0 ? (
          // 保持预览主体在同会话内稳定挂载，切换文件页签时右侧文件树固定不动且保留展开目录与滚动位置。
          <div
            role="tabpanel"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {children}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 p-6 text-sm text-muted-foreground">
            <p>暂无打开的文件</p>
            <Button type="button" size="sm" variant="outline" onClick={onHide}>
              返回对话
            </Button>
          </div>
        )}
      </Tabs>
    </div>
  )
}
