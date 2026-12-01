import { useState } from "react"
import {
  ArrowUpIcon,
  ChevronDownIcon,
  ListEndIcon,
  PencilIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import type { AgentSteerItem } from "../../model/agent-state"
import styles from "../../styles/agent-composer.module.css"

/** 一体化顶部待发送队列区：内嵌于输入壳顶部，与底部工作区托盘对称，默认紧凑展示并支持折叠。 */
export function AgentSteerQueue({
  items,
  generating,
  steeringId,
  onSteerNow,
  onEdit,
  onRemove,
}: {
  items: AgentSteerItem[]
  generating: boolean
  steeringId: string | null
  onSteerNow: (item: AgentSteerItem) => void
  onEdit: (itemId: string) => void
  onRemove: (itemId: string) => void
}) {
  const reduced = Boolean(useReducedMotion())
  const [collapsed, setCollapsed] = useState(false)

  return (
    <AnimatePresence initial={false}>
      {items.length > 0 && (
        <motion.div
          key="steer-queue"
          className={styles.steerSection}
          initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={
            reduced
              ? { opacity: 0, transition: { duration: 0 } }
              : {
                  opacity: 0,
                  height: 0,
                  transition: { duration: motionTokens.duration.exit },
                }
          }
          transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
        >
          <div className={styles.steerHeader}>
            <button
              type="button"
              className={styles.steerHeaderBtn}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((value) => !value)}
            >
              <ListEndIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 opacity-75"
              />
              <span>待发送队列</span>
              <span className={styles.steerCount}>{items.length}</span>
              <ChevronDownIcon
                aria-hidden="true"
                className={styles.steerChevron}
                data-collapsed={collapsed ? "true" : undefined}
              />
            </button>
          </div>

          <AnimatePresence initial={false}>
            {!collapsed && (
              <motion.ul
                key="steer-list"
                className={styles.steerList}
                aria-label="待发送引导队列"
                initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={
                  reduced
                    ? { opacity: 0, transition: { duration: 0 } }
                    : {
                        opacity: 0,
                        height: 0,
                        transition: { duration: motionTokens.duration.exit },
                      }
                }
                transition={
                  reduced ? { duration: 0 } : motionTokens.spring.smooth
                }
              >
                <AnimatePresence initial={false} mode="popLayout">
                  {items.map((item, index) => {
                    const isSteering = steeringId === item.id
                    return (
                      <motion.li
                        key={item.id}
                        layout={reduced ? false : "position"}
                        initial={
                          reduced ? { opacity: 0 } : { opacity: 0, y: -4 }
                        }
                        animate={{ opacity: 1, y: 0 }}
                        exit={
                          reduced
                            ? { opacity: 0, transition: { duration: 0 } }
                            : {
                                opacity: 0,
                                y: -4,
                                transition: {
                                  duration: motionTokens.duration.exit,
                                },
                              }
                        }
                        transition={
                          reduced ? { duration: 0 } : motionTokens.spring.snappy
                        }
                        className={styles.steerRow}
                        data-steering={isSteering ? "true" : undefined}
                      >
                        <span className={styles.steerIndex} aria-hidden="true">
                          {index + 1}
                        </span>
                        <button
                          type="button"
                          className={styles.steerTextBtn}
                          title={item.text}
                          onClick={() => onEdit(item.id)}
                        >
                          {item.text}
                        </button>

                        <div className={styles.steerActions}>
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  className={styles.steerNowBtn}
                                  disabled={isSteering}
                                  onClick={() => onSteerNow(item)}
                                />
                              }
                            >
                              <ArrowUpIcon
                                aria-hidden="true"
                                className="size-3"
                              />
                              <span>
                                {isSteering
                                  ? "发送中…"
                                  : generating
                                    ? "立即引导"
                                    : "立即发送"}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="top">
                              {generating
                                ? "中断当前步骤并立即按此指令引导"
                                : "立即发送此消息"}
                            </TooltipContent>
                          </Tooltip>

                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  className={styles.steerIconBtn}
                                  aria-label="编辑排队消息"
                                  disabled={isSteering}
                                  onClick={() => onEdit(item.id)}
                                />
                              }
                            >
                              <PencilIcon
                                aria-hidden="true"
                                className="size-3"
                              />
                            </TooltipTrigger>
                            <TooltipContent side="top">回填编辑</TooltipContent>
                          </Tooltip>

                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  className={styles.steerIconBtn}
                                  aria-label="移除排队消息"
                                  disabled={isSteering}
                                  onClick={() => onRemove(item.id)}
                                />
                              }
                            >
                              <XIcon aria-hidden="true" className="size-3.5" />
                            </TooltipTrigger>
                            <TooltipContent side="top">移除</TooltipContent>
                          </Tooltip>
                        </div>
                      </motion.li>
                    )
                  })}
                </AnimatePresence>
              </motion.ul>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
