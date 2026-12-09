// Local Base UI adapter shared by AI Elements disclosures.
"use client"

import { Accordion as accordion_primitive } from "@base-ui/react/accordion"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
} from "@/components/ui/accordion"
import { cn } from "cn"
import { ChevronRightIcon } from "lucide-react"
import type { ComponentProps } from "react"

export function Disclosure({
  defaultOpen = false,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "defaultValue"> & { defaultOpen?: boolean }) {
  return (
    <Accordion
      defaultValue={defaultOpen ? ["content"] : []}
      className={cn("min-w-0", className)}
      {...props}
    >
      <AccordionItem value="content">{children}</AccordionItem>
    </Accordion>
  )
}

export function DisclosureTrigger({
  className,
  ...props
}: ComponentProps<typeof accordion_primitive.Trigger>) {
  return (
    <accordion_primitive.Header render={<div className="flex min-w-0" />}>
      <accordion_primitive.Trigger
        type="button"
        className={cn(
          "group/disclosure-trigger flex min-w-0 items-center gap-1.5 py-1 text-left text-sm leading-4 font-normal text-muted-foreground transition-colors outline-none hover:text-foreground",
          className
        )}
        {...props}
      />
    </accordion_primitive.Header>
  )
}

export function DisclosureChevron() {
  return (
    <ChevronRightIcon
      aria-hidden="true"
      strokeWidth={1.5}
      className="size-3.5 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-focus-visible/disclosure-trigger:stroke-[2.5] group-focus-visible/disclosure-trigger:text-foreground group-aria-expanded/disclosure-trigger:rotate-90 motion-reduce:transition-none"
    />
  )
}

export function DisclosureContent({
  className,
  ...props
}: ComponentProps<typeof AccordionContent>) {
  return (
    <AccordionContent
      // The installed animation expects Radix's name; Base UI provides this measured variable.
      render={
        <div className="[--radix-accordion-content-height:var(--accordion-panel-height)] motion-reduce:animate-none!" />
      }
      className={cn("pb-0", className)}
      {...props}
    />
  )
}
