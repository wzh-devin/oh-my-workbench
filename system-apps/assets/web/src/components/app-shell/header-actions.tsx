"use client"

import { createContext, useContext, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { BreadcrumbItem, BreadcrumbSeparator } from "@/components/ui/breadcrumb"

// ── Header Actions ──
// Page controls render in the header while retaining their own providers and state.

type HeaderActionsContextType = {
  slot: HTMLElement | null
  setSlot: (slot: HTMLElement | null) => void
}

const HeaderActionsContext = createContext<HeaderActionsContextType>({
  slot: null,
  setSlot: () => {},
})

export function HeaderActionsProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)

  return (
    <HeaderActionsContext.Provider value={{ slot, setSlot }}>
      {children}
    </HeaderActionsContext.Provider>
  )
}

/** Keep the trailing separator hidden until the page supplies its breadcrumb. */
export function HeaderActionsSlot({
  breadcrumb = false,
}: {
  breadcrumb?: boolean
}) {
  const { setSlot } = useContext(HeaderActionsContext)

  if (breadcrumb) {
    return (
      <>
        <BreadcrumbSeparator className="has-[+li:empty]:hidden" />
        <BreadcrumbItem ref={setSlot} className="min-w-0 empty:hidden" />
      </>
    )
  }
  return <div ref={setSlot} className="flex items-center gap-2" />
}

/**
 * Renders its children in the header's slot. Nothing renders on the server or
 * before the slot mounts, since a portal needs its target in the DOM.
 */
export function HeaderActions({ children }: { children: ReactNode }) {
  const { slot } = useContext(HeaderActionsContext)

  return slot ? createPortal(children, slot) : null
}
