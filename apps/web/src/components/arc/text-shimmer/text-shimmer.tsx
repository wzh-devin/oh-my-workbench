import { cn } from "cn"
import styles from "./text-shimmer.module.css"

/** Arc TextShimmer：进行中状态以柔和光带扫过文字，完成后静默收敛为实色。 */
export function ArcTextShimmer({
  children,
  active = true,
  className,
}: {
  children: string
  active?: boolean
  className?: string
}) {
  return (
    <span
      className={cn(styles.shimmer, className)}
      data-active={active ? "true" : undefined}
      aria-busy={active || undefined}
    >
      {children}
    </span>
  )
}
