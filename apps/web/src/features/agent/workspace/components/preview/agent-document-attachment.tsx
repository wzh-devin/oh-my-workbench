import { Button } from "@base-ui/react/button"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import type { AgentSession } from "../../model/agent-state"

export function AgentDocumentAttachment({
  document,
  onOpen,
}: {
  document: NonNullable<AgentSession["document"]>
  onOpen: () => void
}) {
  return (
    <li className="min-w-0">
      <Button
        type="button"
        aria-label={`打开${document.name}`}
        title={document.name}
        className="flex w-fit max-w-full min-w-0 cursor-pointer items-start gap-1.5 text-left text-sm leading-6 font-medium text-blue-700 underline-offset-4 transition-colors outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-blue-400"
        onClick={onOpen}
      >
        <span className="mt-0.5 flex shrink-0" aria-hidden="true">
          <FileTypeIcon file={{ name: document.name, type: "" }} size="mini" />
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {document.name}
        </span>
      </Button>
    </li>
  )
}
