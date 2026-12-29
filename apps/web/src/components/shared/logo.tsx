import { Link } from "react-router"

import { Item } from "@/components/ui/item"

/** 直接在工作台布局内返回 Agent 首页，保留已挂载的会话。 */
export function Logo() {
  return (
    <Item
      render={<Link to="/agent" aria-label="工作台首页" />}
      className="flex size-7 shrink-0 items-center justify-center p-0"
    >
      <img
        src="/logo.svg?v=3"
        width="28"
        height="28"
        alt=""
        className="size-full dark:invert"
      />
    </Item>
  )
}
