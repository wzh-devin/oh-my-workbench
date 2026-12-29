import { useState, type ReactNode } from "react"
import { SearchIcon, XIcon } from "lucide-react"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"
import { Button } from "@/components/ui/button"
import { Empty, EmptyTitle } from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"

/** Keep search and status selection local to the displayed collection across refreshes. */
export function SandboxList<T>({
  items,
  groups,
  groupOf,
  searchText,
  placeholder,
  children,
  summary,
  columns = false,
}: {
  items: T[]
  groups: Record<string, string>
  groupOf: (item: T) => string
  searchText: (item: T) => string
  placeholder: string
  children: (item: T) => ReactNode
  summary?: (matches: T[], group: string) => ReactNode
  columns?: boolean
}) {
  const [query, setQuery] = useState("")
  const [group, setGroup] = useState("")
  const term = query.trim().toLowerCase()
  const matches = term
    ? items.filter((item) => searchText(item).toLowerCase().includes(term))
    : items
  const visible = group
    ? matches.filter((item) => groupOf(item) === group)
    : matches

  return (
    <div className="grid min-w-0 gap-4">
      {summary?.(matches, group)}
      {(items.length > 1 || query || group) && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <SegmentedSwitch
            aria-label="分类筛选"
            value={group}
            onValueChange={(value) => setGroup(value ?? "")}
            className="max-w-full flex-wrap"
          >
            <SegmentedSwitchItem value="">
              全部 <span className="tabular-nums">{matches.length}</span>
            </SegmentedSwitchItem>
            {Object.entries(groups).map(([value, label]) => (
              <SegmentedSwitchItem key={value} value={value}>
                {label}{" "}
                <span className="tabular-nums">
                  {matches.filter((item) => groupOf(item) === value).length}
                </span>
              </SegmentedSwitchItem>
            ))}
          </SegmentedSwitch>
          <InputGroup className="grow basis-60 @2xl:grow-0">
            <InputGroupInput
              type="text"
              aria-label={placeholder}
              placeholder={placeholder}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            {query && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  aria-label="清空搜索"
                  onClick={() => setQuery("")}
                >
                  <XIcon aria-hidden />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>
      )}
      {visible.length ? (
        <div
          className={
            columns && visible.length > 1
              ? "grid min-w-0 gap-4 @3xl:grid-cols-2"
              : "grid min-w-0 gap-4"
          }
        >
          {visible.map(children)}
        </div>
      ) : (
        <Empty role="status">
          <EmptyTitle>没有匹配的结果</EmptyTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setGroup("")
              setQuery("")
            }}
          >
            清除筛选
          </Button>
        </Empty>
      )}
    </div>
  )
}
