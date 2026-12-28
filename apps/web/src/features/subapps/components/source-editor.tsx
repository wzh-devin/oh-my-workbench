import { useViewMotion } from "@workbench/ui/use-view-motion"
import { useState } from "react"
import { FileIcon, FolderIcon, ArrowUpIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { workspaceApi } from "@/features/agent/workspace/api/workspace-api"
import type { AppProject } from "../model/types"
import { useResource } from "../model/use-resource"
import { RegionError } from "./region-error"

/** Browse project files without starting a sandbox. Leave dirty text in place until saved or discarded. */
export function SourceEditor({
  project,
  onClose,
}: {
  project: AppProject
  onClose: () => void
}) {
  const { workspaceId, root } = project
  const [dir, setDir] = useState(root)
  const [file, setFile] = useState("")
  const [draft, setDraft] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState("")
  const tree = useResource(
    (signal) => workspaceApi.listTree(workspaceId, dir, signal),
    [workspaceId, dir]
  )
  const text = useResource(
    (signal) =>
      file
        ? workspaceApi.readFile(workspaceId, file, signal)
        : Promise.resolve(null),
    [workspaceId, file]
  )
  const content = useViewMotion(
    JSON.stringify([dir, file, preview]),
    file ? text.loading : tree.loading
  )
  const dirty = draft !== undefined && draft !== text.data

  /** Check for edits made by another tool since opening the file before writing. */
  async function save() {
    if (!file || draft === undefined || saving) return
    setSaving(true)
    setError("")
    try {
      const latest = await workspaceApi.readFile(workspaceId, file)
      if (latest !== text.data)
        throw new Error(
          "文件已在其他位置修改。请复制要保留的内容，放弃本次修改并重新打开。"
        )
      await workspaceApi.writeFile(workspaceId, file, draft)
      text.replace(draft)
      setDraft(undefined)
      toast.success("已保存到工作区")
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试")
    } finally {
      setSaving(false)
    }
  }

  /** Return to the current directory without retaining editor state for the next file. */
  function back() {
    setFile("")
    setDraft(undefined)
    setPreview(false)
    setError("")
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving && !dirty) onClose()
      }}
    >
      <DialogContent
        className="flex max-h-dvh min-w-0 flex-col sm:max-w-3xl"
        showCloseButton={!dirty && !saving}
      >
        <DialogHeader>
          <DialogTitle className="truncate">
            编辑源码 · {file || dir}
          </DialogTitle>
        </DialogHeader>
        <div ref={content} className="grid min-h-0 min-w-0 gap-2 overflow-auto">
          {file ? (
            text.error ? (
              <RegionError
                message={text.error}
                onRetry={() => void text.reload()}
              />
            ) : text.data === null ? (
              <Skeleton className="h-32" />
            ) : preview ? (
              <>
                <p className="text-xs text-muted-foreground">
                  仅预览当前 HTML，脚本和外部资源已禁用。
                </p>
                <iframe
                  sandbox=""
                  className="aspect-video w-full bg-background"
                  title="HTML 预览"
                  srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'"><style>html{background:white}</style>${draft ?? text.data}`}
                />
              </>
            ) : (
              <Textarea
                aria-label="源码"
                rows={16}
                className="field-sizing-fixed font-mono"
                value={draft ?? text.data}
                spellCheck={false}
                disabled={saving}
                onChange={(e) => setDraft(e.target.value)}
              />
            )
          ) : tree.error ? (
            <RegionError
              message={tree.error}
              onRetry={() => void tree.reload()}
            />
          ) : !tree.data ? (
            <Skeleton className="h-24" />
          ) : (
            <>
              {dir !== root && (
                <Button
                  type="button"
                  variant="ghost"
                  className="justify-start"
                  onClick={() =>
                    setDir(dir.split("/").slice(0, -1).join("/") || root)
                  }
                >
                  <ArrowUpIcon aria-hidden="true" />
                  上级目录
                </Button>
              )}
              {tree.data.length === 0 && (
                <div className="flex items-center justify-between gap-2 text-sm">
                  目录为空
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void tree.reload()}
                  >
                    刷新
                  </Button>
                </div>
              )}
              {tree.data.map((item) => (
                <Button
                  key={item.path}
                  type="button"
                  variant="ghost"
                  className="min-w-0 justify-start"
                  disabled={
                    !item.isDir &&
                    !/\.(?:html?|css|[mc]?[jt]sx?|json|md|txt|vue|svelte|py|go|sh|yaml|yml|toml|xml)$/i.test(
                      item.name
                    )
                  }
                  onClick={() =>
                    item.isDir ? setDir(item.path) : setFile(item.path)
                  }
                >
                  {item.isDir ? (
                    <FolderIcon aria-hidden="true" />
                  ) : (
                    <FileIcon aria-hidden="true" />
                  )}
                  <span className="truncate">{item.name}</span>
                </Button>
              ))}
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          {file ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={back}
              >
                {dirty ? "放弃修改" : "返回目录"}
              </Button>
              {/\.html?$/i.test(file) && text.data !== null && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPreview(!preview)}
                >
                  {preview ? "返回编辑" : "预览首页"}
                </Button>
              )}
              <Button
                type="button"
                disabled={!dirty || saving}
                onClick={() => void save()}
              >
                {saving ? "保存中…" : "保存文件"}
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" onClick={onClose}>
              关闭
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
