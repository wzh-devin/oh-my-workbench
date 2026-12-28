import { z } from "zod"
import { APP_TOOL } from "@workbench/agent-tools/enums"
import { Button, buttonVariants } from "@/components/ui/button"
import type { ChatMessagePart } from "../../api/chat-api"
import styles from "../../styles/agent-chat.module.css"

// The server supplies a platform link bound to the installation that produced the action.
const interaction = z.object({
  kind: z.literal(APP_TOOL.LINK),
  href: z.string().startsWith("/apps/open?"),
  label: z.string().min(1),
})
/** Present transient browser actions only for the run submitted on this screen. */
export function AppActionCard({
  parts,
  onDismiss,
}: {
  parts: ChatMessagePart[]
  onDismiss: () => void
}) {
  let destinationData: z.infer<typeof interaction> | undefined
  // Show the last interaction returned by a completed operation.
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
  const { href, label } = destinationData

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
            className={buttonVariants({ size: "sm" })}
            onClick={onDismiss}
          >
            打开应用
          </a>
        </div>
      </div>
    </section>
  )
}
