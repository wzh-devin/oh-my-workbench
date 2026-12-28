import { useId, useState, type ReactNode, type Ref } from "react"
import { CircleHelpIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"

/** Show sandbox guidance and route activation to the editor for editable previews. */
export function SandboxHelp({
  ref,
  label,
  title,
  openOnHover,
  onEdit,
  disabled,
  children,
}: {
  ref?: Ref<HTMLButtonElement>
  label: string
  title: string
  openOnHover?: boolean
  onEdit?: () => void
  disabled?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const descriptionId = useId()

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        // A press can either open or close a hovered preview. Both should edit.
        if (onEdit && details.reason === "trigger-press") {
          setOpen(false)
          onEdit()
          return
        }
        setOpen(next)
      }}
    >
      <PopoverTrigger
        ref={ref}
        disabled={disabled}
        openOnHover={openOnHover}
        aria-describedby={open ? descriptionId : undefined}
        onFocus={(event) => {
          if (onEdit && event.currentTarget.matches(":focus-visible")) {
            setOpen(true)
          }
        }}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            className="text-muted-foreground"
          />
        }
      >
        <CircleHelpIcon aria-hidden className="size-4" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        initialFocus={onEdit ? false : undefined}
        finalFocus={onEdit ? false : undefined}
        className="max-w-[calc(100vw-2rem)]"
      >
        <PopoverTitle className="wrap-anywhere">{title}</PopoverTitle>
        <PopoverDescription
          id={descriptionId}
          className="text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap"
        >
          {children}
        </PopoverDescription>
      </PopoverContent>
    </Popover>
  )
}
