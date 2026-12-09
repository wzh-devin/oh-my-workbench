"use client"

import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { SidePanel } from "@/components/shared/side-panel"

const DetailContext = createContext<{
  slot: HTMLElement | null
  setSlot: (node: HTMLElement | null) => void
  open: boolean
  setOpen: (open: boolean) => void
}>({ slot: null, setSlot: () => {}, open: false, setOpen: () => {} })

/** 页面将详情放入与header并列的框架槽位，未注册时不占宽度。 */
export function DetailPanelProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  return (
    <DetailContext.Provider value={{ slot, setSlot, open, setOpen }}>
      {children}
    </DetailContext.Provider>
  )
}

export function DetailPanel({
  open,
  children,
}: {
  open: boolean
  children: ReactNode
}) {
  const { slot, setOpen } = useContext(DetailContext)
  useLayoutEffect(() => {
    setOpen(open)
  }, [open, setOpen])
  useLayoutEffect(() => () => setOpen(false), [setOpen])
  return slot ? createPortal(children, slot) : null
}

const previewWidth = (available: number) => available * 0.52

/** 框架只提供挂载位置，开合与拖动由共享侧栏处理。 */
export function DetailPanelSlot() {
  const { open, setSlot } = useContext(DetailContext)
  return (
    <SidePanel
      label="预览抽屉区域"
      open={open}
      initialWidth={previewWidth}
      minWidth={280}
      minMainWidth={400}
      resizeLabel="调整预览宽度"
      className={open ? "hidden border-l md:flex" : "hidden md:flex"}
    >
      <div
        ref={setSlot}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      />
    </SidePanel>
  )
}
