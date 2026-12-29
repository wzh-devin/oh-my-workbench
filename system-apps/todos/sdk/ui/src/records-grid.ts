import { cva } from "class-variance-authority"

// ReUI 的排序按钮高 24px，纯文本表头也要留出同样的高度，避免列变化时表体跳动。
export const recordColumnHeaderVariants = cva(
  "min-h-6 text-sm font-medium text-muted-foreground hover:text-foreground",
  {
    variants: {
      centered: {
        true: "justify-center text-center",
        false: "justify-start text-left",
      },
    },
    defaultVariants: { centered: false },
  }
)

/** 为 ReUI DataGrid 提供统一的列表布局，仅选择列的复选框触发行高亮。 */
export function getRecordsGridProps({ loading }: { loading: boolean }) {
  return {
    tableLayout: {
      dense: true,
      rowBorder: !loading,
      width: "fixed" as const,
      columnsResizable: true,
    },
    tableClassNames: {
      base: "text-sm font-normal",
      // 只在静止时隐藏未排序图标，避免同权重的悬停和焦点规则受生成顺序影响。
      headerRow:
        "bg-background [&>th]:py-2 [&>th[aria-sort=none]:not(:hover,:focus-within)_svg]:opacity-0",
      bodyRow:
        "group/entry transition-colors focus-within:bg-muted/60 hover:bg-muted/60 motion-reduce:transition-none has-[[data-row-select][aria-checked=true]]:bg-accent [&>td]:border-border/60 [&>td]:py-2",
      edgeCell: "first:ps-4 last:pe-4",
    },
  }
}
