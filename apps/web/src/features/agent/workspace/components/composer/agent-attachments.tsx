import { useMemo } from "react"
import { Link } from "react-router"
import {
  Attachment,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
  type AttachmentData,
} from "@/components/ai-elements/attachments"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import type { AgentReference } from "../../model/agent-state"

/** 只在展示边界适配 AI Elements 类型，业务会话继续保存原始引用。 */
function ReferenceChip({
  reference,
  removable,
  onPreview,
}: {
  reference: AgentReference
  removable: boolean
  onPreview: (reference: AgentReference) => void
}) {
  const { active, dispatch } = useAgentWorkspace()
  const attachment = useMemo<AttachmentData>(
    () =>
      reference.kind === "page"
        ? {
            id: reference.id,
            type: "source-document",
            sourceId: reference.href,
            title: reference.name,
            mediaType: "text/html",
          }
        : {
            id: reference.id,
            type: "file",
            filename: reference.name,
            mediaType: reference.mediaType ?? "text/plain",
            url:
              reference.previewUrl ??
              `data:text/plain;charset=utf-8,${encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(reference.content)))}`,
          },
    [reference]
  )
  return (
    <Attachment
      data={attachment}
      onRemove={
        removable && active
          ? () =>
              dispatch({
                type: "detach",
                id: active.id,
                referenceId: reference.id,
              })
          : undefined
      }
    >
      {reference.kind === "page" ? (
        <Link
          to={reference.href}
          className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <AttachmentPreview />
          <AttachmentInfo />
        </Link>
      ) : (
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 self-stretch text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => onPreview(reference)}
        >
          <AttachmentPreview />
          <AttachmentInfo />
        </button>
      )}
      {removable && <AttachmentRemove label={`移除引用 ${reference.name}`} />}
    </Attachment>
  )
}

/** 输入区与历史消息复用同一附件列表，历史引用不会随当前移除操作变化。 */
export function AgentAttachments({
  references,
  removable = false,
  onPreview,
  className,
}: {
  references: AgentReference[]
  removable?: boolean
  onPreview: (reference: AgentReference) => void
  className?: string
}) {
  if (!references.length) return null
  return (
    <Attachments
      variant="inline"
      aria-label={removable ? "会话引用" : "消息引用"}
      className={className}
    >
      {references.map((reference) => (
        <ReferenceChip
          key={reference.id}
          reference={reference}
          removable={removable}
          onPreview={onPreview}
        />
      ))}
    </Attachments>
  )
}
