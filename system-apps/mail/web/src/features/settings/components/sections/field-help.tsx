import { useId, useRef, useState, type ReactNode } from "react"
import { CircleQuestionMarkIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/** 让鼠标悬停、键盘聚焦和触屏点按都能查看字段说明。 */
export function FieldHelp({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const helpId = useId()
  const touch = useRef(false)
  const [open, setOpen] = useState(false)
  return (
    <Tooltip
      open={open}
      onOpenChange={(next, details) => {
        // 触屏点按后浏览器会模拟鼠标离开，此时仍需保留说明。
        if (touch.current && details.reason === "trigger-hover") return
        setOpen(next)
      }}
    >
      <TooltipTrigger
        aria-label={`${label}说明`}
        aria-describedby={open ? helpId : undefined}
        closeOnClick={false}
        onPointerEnter={(event) => {
          touch.current = event.pointerType === "touch"
        }}
        onClick={() => setOpen(!touch.current || !open)}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
          />
        }
      >
        <CircleQuestionMarkIcon aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent
        id={helpId}
        role="tooltip"
        className="max-w-[min(17rem,calc(100vw-2rem))] leading-relaxed"
      >
        <span>{children}</span>
      </TooltipContent>
    </Tooltip>
  )
}
