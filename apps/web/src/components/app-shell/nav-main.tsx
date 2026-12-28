"use client"

import {
  restrictToFirstScrollableAncestor,
  restrictToVerticalAxis,
} from "@dnd-kit/modifiers"
import { useState } from "react"
import { Link } from "react-router"

import {
  Sortable,
  SortableItem,
  SortableItemHandle,
} from "@/components/reui/sortable"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { requestListRefresh } from "@/lib/requests/invalidation"

import { INNER_NAV, type NavItem } from "./data"

interface NavMainProps {
  label: string
  items: NavItem[]
  activeNav: string
  onReorder?: (ids: string[]) => void
}

/** 渲染一组导航链接，仅允许在支持排序的组内纵向移动。 */
export function NavMain({ label, items, activeNav, onReorder }: NavMainProps) {
  const { isMobile, setOpenMobile } = useSidebar()
  const [dragging, setDragging] = useState(false)
  const sortable = onReorder && items.length > 1
  const menuProps = { "aria-label": label, className: "gap-0.5" }

  const links = items.map((item) => {
    const link = (
      <SidebarMenuButton
        render={
          <Link to={item.href} draggable={sortable ? false : undefined} />
        }
        tooltip={{ children: item.label, hidden: dragging }}
        isActive={activeNav === item.id}
        aria-label={item.label}
        aria-current={activeNav === item.id ? "page" : undefined}
        onClick={() => {
          requestListRefresh(item.id)
          const panel = INNER_NAV[item.id]
          // 有二级导航时保留抽屉，直接打开子应用时关闭。
          if (isMobile && !panel?.sections.length && !panel?.pagePanel) {
            setOpenMobile(false)
          }
        }}
        className="relative justify-center"
      >
        {sortable ? (
          // 拖动手柄覆盖整个图标，键盘焦点留给链接，Enter 仍然打开应用。
          <SortableItemHandle
            render={<span />}
            className="absolute inset-0 flex items-center justify-center select-none [-webkit-touch-callout:none]"
          >
            {item.icon}
          </SortableItemHandle>
        ) : (
          item.icon
        )}
      </SidebarMenuButton>
    )

    return sortable ? (
      <SortableItem
        key={item.id}
        value={item.id}
        render={<SidebarMenuItem />}
        role="listitem"
        tabIndex={-1}
        className="list-none motion-reduce:transition-none! data-[dragging=true]:[&>a]:bg-accent"
      >
        {link}
      </SortableItem>
    ) : (
      <SidebarMenuItem key={item.id}>{link}</SidebarMenuItem>
    )
  })

  if (!sortable) return <SidebarMenu {...menuProps}>{links}</SidebarMenu>

  return (
    <Sortable
      render={<SidebarMenu {...menuProps} />}
      value={items}
      getItemValue={(item) => item.id}
      modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
      // 长按后原地松手也会合成链接点击，需在排序结束前取消浏览器的默认行为。
      onTouchEndCapture={(event) => {
        if (dragging) event.preventDefault()
      }}
      onDragStart={() => setDragging(true)}
      onDragCancel={() => setDragging(false)}
      onDragEnd={() => setDragging(false)}
      onValueChange={(next) => onReorder(next.map((item) => item.id))}
    >
      {links}
    </Sortable>
  )
}
