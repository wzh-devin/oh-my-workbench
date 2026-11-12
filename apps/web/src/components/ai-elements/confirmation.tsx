// AI Elements (Vercel), Apache-2.0. Source and local adaptations: ./README.md
"use client"

import { Button } from "@/components/ui/button"
import { cn } from "cn"
import type { ToolUIPart } from "ai"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import type { ComponentProps, ReactNode } from "react"
import { createContext, useContext, useMemo } from "react"

type ToolUIPartApproval =
  | {
      id: string
      approved?: never
      reason?: never
    }
  | {
      id: string
      approved: boolean
      reason?: string
    }
  | {
      id: string
      approved: true
      reason?: string
    }
  | {
      id: string
      approved: false
      reason?: string
    }
  | undefined

interface ConfirmationContextValue {
  approval: ToolUIPartApproval
  state: ToolUIPart["state"]
}

const ConfirmationContext = createContext<ConfirmationContextValue | null>(null)

const useConfirmation = () => {
  const context = useContext(ConfirmationContext)

  if (!context) {
    throw new Error("Confirmation components must be used within Confirmation")
  }

  return context
}

export type ConfirmationProps = Omit<
  ComponentProps<typeof motion.section>,
  "children"
> & {
  children?: ReactNode
  approval?: ToolUIPartApproval
  state: ToolUIPart["state"]
}

export const Confirmation = ({
  className,
  approval,
  state,
  children,
  ...props
}: ConfirmationProps) => {
  const contextValue = useMemo(() => ({ approval, state }), [approval, state])
  const reducedMotion = useReducedMotion()

  return (
    <AnimatePresence initial={false}>
      {approval &&
        state !== "input-streaming" &&
        state !== "input-available" && (
          <motion.section
            key={approval.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={
              reducedMotion
                ? { duration: 0.15 }
                : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
            }
            className={cn("flex flex-col items-start gap-3 text-sm", className)}
            {...props}
          >
            <ConfirmationContext.Provider value={contextValue}>
              {children}
            </ConfirmationContext.Provider>
          </motion.section>
        )}
    </AnimatePresence>
  )
}

export type ConfirmationTitleProps = ComponentProps<"p">

export const ConfirmationTitle = ({
  className,
  ...props
}: ConfirmationTitleProps) => (
  <p className={cn("font-medium", className)} {...props} />
)

export interface ConfirmationRequestProps {
  children?: ReactNode
}

export const ConfirmationRequest = ({ children }: ConfirmationRequestProps) => {
  const { state } = useConfirmation()

  // Only show when approval is requested
  if (state !== "approval-requested") {
    return null
  }

  return children
}

export interface ConfirmationAcceptedProps {
  children?: ReactNode
}

export const ConfirmationAccepted = ({
  children,
}: ConfirmationAcceptedProps) => {
  const { approval, state } = useConfirmation()

  // Only show when approved and in response states
  if (
    !approval?.approved ||
    (state !== "approval-responded" &&
      state !== "output-denied" &&
      state !== "output-available")
  ) {
    return null
  }

  return children
}

export interface ConfirmationRejectedProps {
  children?: ReactNode
}

export const ConfirmationRejected = ({
  children,
}: ConfirmationRejectedProps) => {
  const { approval, state } = useConfirmation()

  // Only show when rejected and in response states
  if (
    approval?.approved !== false ||
    (state !== "approval-responded" &&
      state !== "output-denied" &&
      state !== "output-available")
  ) {
    return null
  }

  return children
}

export type ConfirmationActionsProps = ComponentProps<"div">

export const ConfirmationActions = ({
  className,
  ...props
}: ConfirmationActionsProps) => {
  const { state } = useConfirmation()

  // Only show when approval is requested
  if (state !== "approval-requested") {
    return null
  }

  return (
    <div
      className={cn("flex flex-wrap items-center gap-2", className)}
      {...props}
    />
  )
}

export type ConfirmationActionProps = ComponentProps<typeof Button>

export const ConfirmationAction = (props: ConfirmationActionProps) => (
  <Button type="button" {...props} />
)
