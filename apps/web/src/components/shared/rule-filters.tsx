import { ListFilterIcon } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { Filters, type FiltersProps } from "@/components/reui/filters/filters"
import {
  useFilterActions,
  useFilterState,
} from "@/components/reui/filters/filters-context"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { RuleFilterBuilder } from "./rule-filter-builder"
import { RULE_FILTER_LABELS } from "./rule-filter-labels"
import { cn } from "@/lib/utils"

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const COUNT_TRANSITION = { duration: 0.15, ease: REVEAL_EASE }

type RuleFiltersProps<V, O> = Pick<
  FiltersProps<V, O>,
  "fields" | "query" | "onQueryChange" | "labels" | "disabled" | "readOnly"
> & { mode?: "inline" | "popover" }

/** 触发器读取 Filters 自身状态，避免重复维护条件数量与禁用状态。 */
function RuleFilterPopover() {
  const { labels, disabled } = useFilterActions()
  const { ruleCount, query } = useFilterState()
  return (
    <Popover>
      <PopoverTrigger
        disabled={disabled}
        render={
          <Button
            type="button"
            variant={ruleCount > 0 ? "secondary" : "outline"}
            size="sm"
            aria-label={
              ruleCount
                ? `${labels.advancedFilter}，${labels.countAnnouncement(ruleCount)}`
                : labels.advancedFilter
            }
          >
            <ListFilterIcon aria-hidden="true" />
            {labels.advancedFilter}
            <AnimatePresence initial={false}>
              {ruleCount > 0 && (
                <motion.span
                  key="count"
                  aria-hidden="true"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={COUNT_TRANSITION}
                  className="text-xs text-muted-foreground tabular-nums"
                >
                  {ruleCount}
                </motion.span>
              )}
            </AnimatePresence>
          </Button>
        }
      />
      <PopoverContent
        align="end"
        aria-label={labels.advancedFilter}
        className={cn(
          "max-w-[calc(100vw-2rem)] p-3",
          query.rules.length ? "w-[min(38rem,calc(100vw-2rem))]" : "w-96"
        )}
      >
        <RuleFilterBuilder />
      </PopoverContent>
    </Popover>
  )
}

/** 全项目统一的规则筛选入口；页面只传字段、查询和业务文案。 */
export function RuleFilters<V = unknown, O = unknown>({
  mode = "popover",
  labels,
  ...props
}: RuleFiltersProps<V, O>) {
  return (
    <Filters {...props} size="sm" labels={{ ...RULE_FILTER_LABELS, ...labels }}>
      {mode === "inline" ? (
        <div className="min-w-0 p-px">
          <Card size="sm" className="w-full bg-muted/20">
            <CardContent className="min-w-0">
              <RuleFilterBuilder />
            </CardContent>
          </Card>
        </div>
      ) : (
        <RuleFilterPopover />
      )}
    </Filters>
  )
}
