import { useState } from "react"
import {
  FileStackIcon,
  GitBranchIcon,
  PackageIcon,
  TagIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  FloatingSheet,
  FloatingSheetFooter,
} from "@/components/shared/floating-sheet"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import {
  pluginApi,
  type PluginInstall,
  type PluginPreview,
} from "../../api/plugin-api"
import { useSettingsAction } from "../../model/settings-state"
import { STATUS, shortDigest } from "./plugin-labels"

/** 安装确认：展示服务端暂存的预览，支持整行点击与全选勾选组件后按预览 ID 安装。 */
export function PluginPreviewSheet({
  preview,
  onClose,
  onInstalled,
}: {
  preview: PluginPreview | null
  onClose: () => void
  onInstalled: (install: PluginInstall) => void
}) {
  const action = useSettingsAction()
  const [error, setError] = useState("")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [shown, setShown] = useState<string | null>(null)

  // 预览切换时以服务端默认勾选为初始值。
  if (preview && shown !== preview.previewId) {
    setShown(preview.previewId)
    setSelected(
      new Set(preview.components.filter((c) => c.selected).map((c) => c.key))
    )
    setError("")
  }

  const selectable = (status: string) =>
    status === "ready" || status === "needs_setup"

  /** 关闭时丢弃尚未安装的预览，释放暂存目录。 */
  const close = () => {
    action.cancel()
    if (preview)
      void pluginApi
        .discardPreview(new AbortController().signal, preview.previewId)
        .catch(() => undefined)
    onClose()
  }

  const install = async () => {
    if (!preview) return
    setError("")
    const result = await action.run((signal) =>
      pluginApi.install(signal, preview.previewId, [...selected])
    )
    if (!result) return
    if ("error" in result) {
      setError(result.error)
      return
    }
    toast.success(preview.installId ? "已更新" : "已安装")
    onInstalled(result.data)
  }

  const visibleComponents =
    preview?.components.filter((c) => c.change !== "removed") ?? []
  const selectableKeys = visibleComponents
    .filter((c) => selectable(c.status))
    .map((c) => c.key)
  const allSelected =
    selectableKeys.length > 0 &&
    selectableKeys.every((key) => selected.has(key))
  const removed = preview?.components.filter((c) => c.change === "removed")
  const groupedDiagnostics = (() => {
    const map = new Map<string, { message: string; count: number }>()
    for (const d of preview?.diagnostics ?? []) {
      const existing = map.get(d.message)
      if (existing) existing.count += 1
      else map.set(d.message, { message: d.message, count: 1 })
    }
    return [...map.values()]
  })()

  const toggleKey = (key: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current)
      if (checked) next.add(key)
      else next.delete(key)
      return next
    })
  }

  return (
    <FloatingSheet
      open={preview !== null}
      onOpenChange={(open) => !open && close()}
      aria-describedby={undefined}
    >
      {preview && (
        <>
          <div className="flex shrink-0 flex-col gap-3.5 border-b px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40">
                  <PackageIcon
                    aria-hidden="true"
                    className="size-4 text-muted-foreground"
                  />
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <SheetTitle className="break-words">
                    {preview.installId ? "更新" : "安装"} {preview.title}
                  </SheetTitle>
                  <span className="text-xs text-muted-foreground">
                    确认需要启用的组件后完成
                    {preview.installId ? "更新" : "安装"}
                  </span>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="关闭安装预览"
                onClick={close}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg bg-muted/45 px-3 py-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <TagIcon aria-hidden="true" className="size-3 shrink-0" />
                <span className="font-mono text-foreground/85">
                  {preview.currentVersion
                    ? `${preview.currentVersion} → ${preview.version}`
                    : preview.version}
                </span>
                {preview.digest && (
                  <span className="font-mono opacity-75">
                    {shortDigest(preview.digest)}
                  </span>
                )}
              </span>
              {preview.origin.repo && (
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <GitBranchIcon
                    aria-hidden="true"
                    className="size-3 shrink-0"
                  />
                  <span className="truncate font-mono">
                    {preview.origin.repo}
                  </span>
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <FileStackIcon aria-hidden="true" className="size-3 shrink-0" />
                {preview.files} 个文件
              </span>
            </div>
          </div>

          <ScrollArea className="min-h-0 flex-1" aria-label="安装内容">
            <div className="flex flex-col gap-5 px-5 py-4 text-sm">
              {preview.description && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {preview.description}
                </p>
              )}

              {preview.installId && !preview.contentChanged && (
                <Alert variant="info">
                  <AlertDescription>内容与当前版本相同。</AlertDescription>
                </Alert>
              )}

              <section aria-label="组件" className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    选择组件（已选 {selected.size} / {selectableKeys.length}）
                  </h3>
                  {selectableKeys.length > 1 && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        setSelected(
                          allSelected ? new Set() : new Set(selectableKeys)
                        )
                      }
                    >
                      {allSelected ? "取消全选" : "全选"}
                    </Button>
                  )}
                </div>
                <div className="flex flex-col gap-2">
                  {visibleComponents.map((c) => {
                    const status = STATUS[c.status] ?? STATUS.unsupported
                    const enabled = selectable(c.status)
                    const checked = selected.has(c.key)
                    return (
                      <label
                        key={c.key}
                        className={cn(
                          "flex items-start gap-3 rounded-xl border border-border bg-card px-3.5 py-3 transition-colors",
                          enabled
                            ? "cursor-pointer hover:border-foreground/15 hover:bg-muted/25"
                            : "cursor-not-allowed opacity-65"
                        )}
                      >
                        <Checkbox
                          aria-label={`安装${c.name}`}
                          className="mt-0.5"
                          checked={checked}
                          disabled={!enabled}
                          onCheckedChange={(next) =>
                            toggleKey(c.key, Boolean(next))
                          }
                        />
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium text-foreground">
                              {c.name}
                            </span>
                            <Badge variant="outline">
                              {c.kind === "skill" ? "技能" : "MCP"}
                            </Badge>
                            {c.change === "added" && (
                              <Badge variant="info-light">新增</Badge>
                            )}
                          </div>
                          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {c.reason ||
                              [c.host, c.description]
                                .filter(Boolean)
                                .join(" · ")}
                            {c.requiresMcp?.length
                              ? ` · 依赖 ${c.requiresMcp.join("、")}`
                              : ""}
                          </p>
                        </div>
                        <Badge variant={status.tone} className="shrink-0">
                          {status.label}
                        </Badge>
                      </label>
                    )
                  })}
                </div>
              </section>

              {removed && removed.length > 0 && (
                <Alert variant="warning">
                  <AlertDescription>
                    <p className="mb-1 text-xs font-medium">
                      新版本不再包含以下组件：
                    </p>
                    <ul className="flex list-disc flex-col gap-0.5 pl-4 text-xs">
                      {removed.map((c) => (
                        <li key={c.key}>{c.name}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              {groupedDiagnostics.length > 0 && (
                <Alert variant="warning">
                  <AlertDescription>
                    <ul className="flex flex-col gap-1 text-xs">
                      {groupedDiagnostics.map((d) => (
                        <li key={d.message}>
                          {d.message}
                          {d.count > 1 && (
                            <span className="ml-1.5 text-muted-foreground tabular-nums">
                              （{d.count} 项）
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              {error && (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </div>
          </ScrollArea>

          <FloatingSheetFooter>
            <span className="text-xs text-muted-foreground tabular-nums">
              已选择 {selected.size} 项组件
            </span>
            <Button
              type="button"
              size="sm"
              className="ml-auto"
              disabled={
                action.pending || !preview.installable || selected.size === 0
              }
              onClick={() => void install()}
            >
              {action.pending && <Spinner aria-label="正在安装" />}
              {action.pending
                ? "安装中"
                : preview.installId
                  ? "确认更新"
                  : error
                    ? "重试安装"
                    : "确认安装"}
            </Button>
          </FloatingSheetFooter>
        </>
      )}
    </FloatingSheet>
  )
}
