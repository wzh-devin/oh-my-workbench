"use client"

import { PreviewCard as preview_card_primitive } from "@base-ui/react/preview-card"
import { cn } from "cn"

function HoverCard({ ...props }: preview_card_primitive.Root.Props) {
  return <preview_card_primitive.Root data-slot="hover-card" {...props} />
}

function HoverCardTrigger({ ...props }: preview_card_primitive.Trigger.Props) {
  return (
    <preview_card_primitive.Trigger data-slot="hover-card-trigger" {...props} />
  )
}

function HoverCardContent({
  className,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 4,
  ...props
}: preview_card_primitive.Popup.Props &
  Pick<
    preview_card_primitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <preview_card_primitive.Portal data-slot="hover-card-portal">
      <preview_card_primitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <preview_card_primitive.Popup
          data-slot="hover-card-content"
          className={cn(
            "z-50 w-64 origin-(--transform-origin) rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className
          )}
          {...props}
        />
      </preview_card_primitive.Positioner>
    </preview_card_primitive.Portal>
  )
}

export { HoverCard, HoverCardTrigger, HoverCardContent }
