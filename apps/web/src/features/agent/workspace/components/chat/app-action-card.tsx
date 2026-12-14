import { useRef, useState } from "react"
import { UploadIcon } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"
import { toast } from "sonner"
import { z } from "zod"
import { APP_TOOL } from "@workbench/agent-tools/enums"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import { Button, buttonVariants } from "@/components/ui/button"
import { assetApi } from "@/features/assets/api/api"
import { assetName } from "@/features/assets/model/asset-rules"
import { enqueueUploads } from "@/features/assets/model/upload-queue"
import type { ChatMessagePart } from "../../api/chat-api"
import styles from "../../styles/agent-chat.module.css"

const destination = z.object({
  kind: z.literal(APP_TOOL.ASSET_UPLOAD),
  target: z.string().min(1),
  connectionId: z.string().regex(/^[1-9]\d*$/),
  parentId: z.string().regex(/^(?:[1-9]\d*)?$/),
})

// Model text must never supply a link. Only accept internal, server-generated receipt URLs.
const interaction = z.discriminatedUnion("kind", [
  destination,
  z.object({
    kind: z.literal(APP_TOOL.LINK),
    href: z
      .string()
      .regex(
        /^\/(?:settings\/notifications|[a-z][a-z0-9_-]*(?:\?[a-zA-Z0-9=&_-]+)?|api\/(?:assets\/entries\/\d+\/content\?download=1|mail\/attachments\/\d+\/download))$/
      ),
    label: z.string().min(1),
  }),
])

/** Present transient browser actions only for the run submitted on this screen. */
export function AppActionCard({
  parts,
  onDismiss,
}: {
  parts: ChatMessagePart[]
  onDismiss: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const reduced = useReducedMotion()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  let destinationData: z.infer<typeof interaction> | undefined
  // Later queries in the same reply must not hide a pending file selection.
  for (const part of [...parts].reverse()) {
    if (
      part.type !== "tool_call" ||
      !part.toolName?.startsWith(APP_TOOL.PREFIX) ||
      part.status !== "completed" ||
      part.isError ||
      !part.output?.startsWith("{")
    )
      continue
    try {
      const parsed = interaction.safeParse(JSON.parse(part.output))
      if (parsed.success) {
        destinationData = parsed.data
        break
      }
    } catch {
      // Older tool outputs can contain free text.
      continue
    }
  }
  if (!destinationData) return null
  if (destinationData.kind === APP_TOOL.LINK) {
    const { href, label } = destinationData
    const download = href.startsWith("/api/")
    return (
      <section
        className={`${styles.checkpointCard} ${styles.uploadCard}`}
        aria-label={label}
        aria-live="polite"
      >
        <div className={styles.checkpointHead}>
          <span className="min-w-0 flex-1 truncate text-sm" title={label}>
            {label}
          </span>
          <div className="flex items-center gap-1.5">
            <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
              取消
            </Button>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              download={download || undefined}
              className={buttonVariants({ size: "sm" })}
              onClick={onDismiss}
            >
              {download ? "下载文件" : "打开应用"}
            </a>
          </div>
        </div>
      </section>
    )
  }
  const { connectionId, parentId, target } = destinationData

  /** 选择后重新核对目标，交由资产队列传输，入队后关闭卡片。 */
  async function selectFiles(files: File[]) {
    if (!files.length) return
    setPending(true)
    setError("")
    try {
      files.forEach((file) => assetName(file.name))
      const signal = AbortSignal.timeout(15000)
      const [stores, folders] = await Promise.all([
        assetApi.connections(signal),
        parentId ? assetApi.directories(signal) : [],
      ])
      const store = stores.find(
        (item) => item.id === connectionId && item.enabled && !item.locked
      )
      const changed = "上传位置已变更或锁定，请重新选择目标目录。"
      if (!store) throw new Error(changed)
      const path = [store.name]
      let id: string | null = parentId
      while (id) {
        const folder = folders.find(
          (item) => item.id === id && item.connectionId === connectionId
        )
        if (
          !folder ||
          folder.locked ||
          folder.inheritedLocked ||
          path.length > 64
        )
          throw new Error(changed)
        path.splice(1, 0, folder.name)
        id = folder.parentId
      }
      if (path.join(" / ") !== target) throw new Error(changed)

      await enqueueUploads(connectionId, parentId || null, files)
      toast.success("已加入资产上传队列")
      onDismiss()
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "加入上传队列失败，请重试"
      )
    } finally {
      setPending(false)
    }
  }
  return (
    <motion.section
      className={`${styles.checkpointCard} ${styles.uploadCard}`}
      aria-label="上传到资产库"
      aria-live="polite"
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
    >
      <div className={styles.checkpointHead}>
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <UploadIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="truncate" title={target}>
            上传到 {target}
          </span>
        </div>
        <input
          ref={input}
          hidden
          type="file"
          multiple
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? [])
            event.currentTarget.value = ""
            void selectFiles(files)
          }}
        />
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={onDismiss}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={pending}
            onClick={() => input.current?.click()}
          >
            {pending ? "处理中…" : error ? "重新选择文件" : "选择文件上传"}
          </Button>
        </div>
      </div>
      {error && (
        <p role="status" className="px-3 pb-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </motion.section>
  )
}
