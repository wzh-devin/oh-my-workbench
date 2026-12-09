// AI Elements (Vercel), Apache-2.0. Source and local adaptations: ./README.md
"use client"

import {
  Disclosure as Collapsible,
  DisclosureContent as CollapsibleContent,
  DisclosureTrigger as CollapsibleTrigger,
  DisclosureChevron,
} from "./disclosure"
import { cn } from "cn"
import type { ComponentProps } from "react"

export type SourcesProps = ComponentProps<"div">

export const Sources = ({ className, ...props }: SourcesProps) => (
  <Collapsible
    className={cn(
      "group/sources not-prose w-fit text-xs text-muted-foreground",
      className
    )}
    {...props}
  />
)

export type SourcesTriggerProps = ComponentProps<typeof CollapsibleTrigger> & {
  count: number
}
export const SourcesTrigger = ({
  className,
  count,
  children,
  ...props
}: SourcesTriggerProps) => (
  <CollapsibleTrigger
    type="button"
    className={cn("text-xs", className)}
    {...props}
  >
    {children ?? (
      <>
        <span>{count} 个来源</span>
        <DisclosureChevron />
      </>
    )}
  </CollapsibleTrigger>
)

export type SourcesContentProps = ComponentProps<typeof CollapsibleContent>
export const SourcesContent = ({
  className,
  ...props
}: SourcesContentProps) => (
  <CollapsibleContent
    className={cn("flex w-fit flex-col gap-2 pt-1", className)}
    {...props}
  />
)

export type SourceProps = ComponentProps<"a">
export const Source = ({ href, title, children, ...props }: SourceProps) => (
  <a
    className="flex items-center gap-2 text-xs transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    href={href}
    rel="noopener noreferrer"
    target="_blank"
    {...props}
  >
    {children ?? (
      <span className="block underline decoration-border underline-offset-4">
        {title}
      </span>
    )}
  </a>
)
