import type { ReactNode } from "react"
export type InnerNavItem = {
  id: string
  label: string
  icon: ReactNode
  /** A route of its own; the route then decides which item is active */
  href?: string
  isActive?: boolean
  badge?: number
}

export type InnerNavSection = {
  id: string
  title: string
  items: InnerNavItem[]
  action?: ReactNode
}
