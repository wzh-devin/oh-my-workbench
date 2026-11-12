// AI Elements (Vercel), Apache-2.0. Source and local adaptations: ./README.md
"use client"

import {
  Disclosure as Collapsible,
  DisclosureContent as CollapsibleContent,
  DisclosureTrigger as CollapsibleTrigger,
  DisclosureChevron,
} from "./disclosure"
import { cn } from "cn"
import { ListChecksIcon } from "lucide-react"
import type { ComponentProps } from "react"

export const Plan = ({
  className,
  ...props
}: ComponentProps<typeof Collapsible>) => (
  <Collapsible
    data-slot="plan"
    className={cn("group/plan not-prose", className)}
    {...props}
  />
)

export const PlanTrigger = ({
  className,
  children,
  ...props
}: ComponentProps<typeof CollapsibleTrigger>) => (
  <CollapsibleTrigger
    type="button"
    data-slot="plan-trigger"
    className={cn("text-xs hover:text-muted-foreground", className)}
    {...props}
  >
    <ListChecksIcon
      className="mr-0.5 size-3.5 shrink-0"
      strokeWidth={1.5}
      aria-hidden="true"
    />
    {children ?? "处理计划"}
    <DisclosureChevron />
  </CollapsibleTrigger>
)

export const PlanContent = ({
  className,
  ...props
}: ComponentProps<typeof CollapsibleContent>) => (
  <CollapsibleContent
    data-slot="plan-content"
    className={cn("py-2 pl-6 text-xs leading-4", className)}
    {...props}
  />
)
