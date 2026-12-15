import { useState } from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  FolderPlusIcon,
  MoreHorizontalIcon,
  PlusIcon,
  Trash2Icon,
  UngroupIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { FilterValuePopover } from "@/components/reui/filters/filters-chip"
import {
  isFilterLocked,
  useFilterActions,
  useFilterState,
} from "@/components/reui/filters/filters-context"
import {
  getFilterField,
  isFilterFieldPickable,
  joinFilterPath,
  splitFilterPath,
} from "@/components/reui/filters/filters-lib"
import {
  getDefaultFilterOperator,
  getFilterArity,
  getFilterOperator,
  operatorTakesValue,
} from "@/components/reui/filters/filters-operators"
import {
  createFilterRule,
  isFilterGroup,
} from "@/components/reui/filters/filters-query"
import type {
  FilterCombinator,
  FilterField,
  FilterGroupNode,
  FilterOperator,
  FilterRule,
} from "@/components/reui/filters/filters-types"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const ROW_SWAP = { duration: 0.15, ease: REVEAL_EASE }
const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

/** 构造带默认操作符的完整规则，避免用户面对空白半成品行。 */
function useRuleMutators<V, O>() {
  const actions = useFilterActions<V, O>()
  const pickableFields = actions.index.all.filter((entry) =>
    isFilterFieldPickable(entry.field)
  )

  const addRuleFor = (path?: string[], parentId?: string) => {
    if (isFilterLocked(actions)) return
    const entry = path
      ? pickableFields.find(
          (item) => joinFilterPath(item.path) === joinFilterPath(path)
        )
      : pickableFields[0]
    if (!entry) return
    const operators = actions.resolveOperators(entry.field)
    const defaultOperator =
      getDefaultFilterOperator(entry.field, operators) ?? ""
    actions.addRule(
      createFilterRule<V>({
        id: actions.nextId(),
        path: entry.path,
        operator: defaultOperator,
      }),
      parentId
    )
  }

  const addGroupWithRule = (parentId?: string) => {
    if (isFilterLocked(actions)) return
    const groupId = actions.addGroup(parentId)
    if (!groupId) return
    addRuleFor(undefined, groupId)
  }

  return { pickableFields, addRuleFor, addGroupWithRule }
}

/** 多选字段的内联弹层值编辑器，点击即切选中状态并实时回显。 */
function MultiSelectValueEditor<V, O>({
  rule,
  field,
  locked,
  onChange,
}: {
  rule: FilterRule<V>
  field: FilterField<V, O>
  locked: boolean
  onChange: (value: V) => void
}) {
  const { labels } = useFilterActions<V, O>()
  const options = field.options ?? []
  const selected = Array.isArray(rule.value)
    ? rule.value.map(String)
    : typeof rule.value === "string" && rule.value
      ? [rule.value]
      : []

  const toggle = (value: string) => {
    const next = selected.includes(value)
      ? selected.filter((item) => item !== value)
      : [...selected, value]
    onChange(next as unknown as V)
  }

  const summary = !selected.length
    ? (field.placeholder ?? labels.selectPlaceholder)
    : selected.length === 1
      ? (options.find((opt) => opt.value === selected[0])?.label ?? selected[0])
      : labels.valueCount(selected.length)

  return (
    <Popover>
      <PopoverTrigger
        disabled={locked}
        render={
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={cn(
              "w-full justify-between font-normal",
              !selected.length && "text-muted-foreground"
            )}
          >
            <span className="truncate">{summary}</span>
            <ChevronDownIcon
              className="size-3.5 shrink-0 opacity-60"
              aria-hidden="true"
            />
          </Button>
        }
      />
      <PopoverContent align="start" className="w-52 p-1">
        {options.length ? (
          <ul className="flex max-h-56 scroll-content flex-col gap-0.5 overflow-y-auto">
            {options.map((option) => {
              const checked = selected.includes(option.value)
              return (
                <li key={option.value}>
                  <button
                    type="button"
                    disabled={option.disabled}
                    onClick={() => toggle(option.value)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent",
                      checked && "bg-accent/60 font-medium"
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-sm border transition-colors",
                        checked
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input"
                      )}
                    >
                      {checked && (
                        <CheckIcon className="size-3" aria-hidden="true" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {option.label}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="px-2 py-3 text-center text-xs text-muted-foreground">
            {labels.empty}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** 按字段类型渲染最直接的内联值控件；自定义编辑器沿用 FilterValuePopover。 */
function RuleValueEditor<V, O>({
  rule,
  field,
  operator,
  locked,
  onChange,
}: {
  rule: FilterRule<V>
  field: FilterField<V, O>
  operator: FilterOperator | undefined
  locked: boolean
  onChange: (value: V | undefined) => void
}) {
  const { labels } = useFilterActions<V, O>()
  const arity = getFilterArity(operator)

  if (field.editor) {
    const label =
      field.valueText &&
      operator &&
      rule.value !== undefined &&
      rule.value !== ""
        ? field.valueText({
            value: rule.value,
            values: Array.isArray(rule.value) ? rule.value : [rule.value],
            field,
            operator,
            options: [],
            labels,
          })
        : (field.placeholder ?? labels.selectPlaceholder)
    return (
      <FilterValuePopover
        rule={rule}
        field={field}
        operator={operator}
        trigger={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={locked}
            className={cn(
              "w-full justify-between font-normal",
              (rule.value === undefined || rule.value === "") &&
                "text-muted-foreground"
            )}
          >
            <span className="truncate">{label}</span>
            <ChevronDownIcon
              className="size-3.5 shrink-0 opacity-60"
              aria-hidden="true"
            />
          </Button>
        }
      />
    )
  }

  if (field.type === "multiselect" || arity === "many") {
    return (
      <MultiSelectValueEditor
        rule={rule}
        field={field}
        locked={locked}
        onChange={onChange}
      />
    )
  }

  if (field.type === "select" || field.type === "boolean") {
    const options =
      field.type === "boolean"
        ? [
            { value: "true", label: "是" },
            { value: "false", label: "否" },
          ]
        : (field.options ?? [])
    const current =
      typeof rule.value === "boolean"
        ? String(rule.value)
        : typeof rule.value === "string"
          ? rule.value
          : ""
    return (
      <Select
        value={current}
        items={options.map((opt) => ({ value: opt.value, label: opt.label }))}
        disabled={locked}
        onValueChange={(next) => {
          if (typeof next !== "string") return
          onChange(
            (field.type === "boolean" ? next === "true" : next) as unknown as V
          )
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label={field.label}
          className={cn(
            "w-full font-normal",
            !current && "text-muted-foreground"
          )}
        >
          <SelectValue
            placeholder={field.placeholder ?? labels.selectPlaceholder}
          />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                disabled={option.disabled}
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    )
  }

  if (arity === "range") {
    const pair = Array.isArray(rule.value) ? rule.value : ["", ""]
    const from = pair[0] == null ? "" : String(pair[0])
    const to = pair[1] == null ? "" : String(pair[1])
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <Input
          type={field.type === "number" ? "number" : "text"}
          aria-label={labels.rangeFrom(field.label)}
          placeholder="起始"
          disabled={locked}
          value={from}
          onChange={(event) => {
            const nextFrom =
              field.type === "number" && event.target.value !== ""
                ? Number(event.target.value)
                : event.target.value
            onChange([nextFrom, pair[1] ?? ""] as unknown as V)
          }}
          className="min-w-0 flex-1"
        />
        <span className="shrink-0 text-xs text-muted-foreground">
          {labels.rangeSeparator}
        </span>
        <Input
          type={field.type === "number" ? "number" : "text"}
          aria-label={labels.rangeTo(field.label)}
          placeholder="结束"
          disabled={locked}
          value={to}
          onChange={(event) => {
            const nextTo =
              field.type === "number" && event.target.value !== ""
                ? Number(event.target.value)
                : event.target.value
            onChange([pair[0] ?? "", nextTo] as unknown as V)
          }}
          className="min-w-0 flex-1"
        />
      </div>
    )
  }

  const textValue =
    rule.value === undefined || rule.value === null ? "" : String(rule.value)

  return (
    <Input
      type={field.type === "number" ? "number" : "text"}
      aria-label={field.label}
      placeholder={field.placeholder ?? labels.valuePlaceholder}
      disabled={locked}
      value={textValue}
      onChange={(event) => {
        const raw = event.target.value
        if (field.type === "number") {
          onChange((raw === "" ? undefined : Number(raw)) as unknown as V)
        } else {
          onChange(raw as unknown as V)
        }
      }}
      className="min-w-0 flex-1"
    />
  )
}

/** 组内并且/或者分段切换胶囊，带滑动高亮指示器。 */
function CombinatorSwitch({
  groupId,
  value,
  disabled,
  onChange,
}: {
  groupId: string
  value: FilterCombinator
  disabled: boolean
  onChange: (next: FilterCombinator) => void
}) {
  const { labels } = useFilterActions()
  const items: { value: FilterCombinator; label: string }[] = [
    { value: "and", label: labels.groupAll },
    { value: "or", label: labels.groupAny },
  ]
  return (
    <div
      role="group"
      aria-label={labels.combinator}
      className="inline-flex items-center rounded-md bg-muted/80 p-0.5"
    >
      {items.map((item) => {
        const active = value === item.value
        return (
          <button
            key={item.value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onChange(item.value)}
            className={cn(
              "relative rounded-sm px-2 py-0.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {active && (
              <motion.span
                layoutId={`rule-combinator-${groupId}`}
                transition={PILL_SPRING}
                className="pointer-events-none absolute inset-0 rounded-sm bg-background shadow-xs ring-1 ring-border/60"
              />
            )}
            <span className="relative z-10">{item.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** 单条条件行：直接内联选择字段、操作符与值，支持一键删除与平滑进出动画。 */
function RuleRow<V, O>({
  rule,
  index,
  groupId,
  combinator,
  depth,
  locked,
  pickableFields,
}: {
  rule: FilterRule<V>
  index: number
  groupId: string
  combinator: FilterCombinator
  depth: number
  locked: boolean
  pickableFields: { path: string[]; field: FilterField<V, O> }[]
}) {
  const actions = useFilterActions<V, O>()
  const field = getFilterField<V, O>(actions.index, rule.path)
  const operators = field
    ? actions
        .resolveOperators(field)
        .filter((op) => !op.hidden || op.value === rule.operator)
    : []
  const operator = getFilterOperator(operators, rule.operator)
  const takesValue = Boolean(rule.operator) && operatorTakesValue(operator)
  const fieldPath = joinFilterPath(rule.path)

  const fieldItems = pickableFields.map((entry) => ({
    value: joinFilterPath(entry.path),
    label: entry.field.label,
  }))
  const operatorItems = operators.map((op) => ({
    value: op.value,
    label: op.label,
  }))

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: -4, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: -8, scale: 0.99 }}
      transition={ROW_SWAP}
      className="group/rule-row flex min-w-0 flex-wrap items-center gap-1.5 rounded-lg bg-background/80 px-2 py-1.5 ring-1 ring-border/60 transition-colors hover:ring-border sm:flex-nowrap"
    >
      <div className="flex w-12 shrink-0 items-center justify-center">
        {index === 0 ? (
          <span className="text-xs font-medium text-muted-foreground">
            {actions.labels.where}
          </span>
        ) : (
          <button
            type="button"
            disabled={locked}
            aria-label={actions.labels.combinatorLabel(
              combinator === "and" ? actions.labels.and : actions.labels.or
            )}
            onClick={() => actions.toggleCombinator(groupId)}
            className="inline-flex items-center justify-center rounded-md bg-muted/80 px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={combinator}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3 }}
                transition={ROW_SWAP}
              >
                {combinator === "and" ? actions.labels.and : actions.labels.or}
              </motion.span>
            </AnimatePresence>
          </button>
        )}
      </div>

      <div className="w-28 shrink-0 sm:w-32">
        <Select
          value={fieldPath}
          items={fieldItems}
          disabled={locked}
          onValueChange={(nextPath) => {
            if (typeof nextPath !== "string" || nextPath === fieldPath) return
            const path = splitFilterPath(nextPath)
            const nextField = getFilterField<V, O>(actions.index, path)
            const nextOps = nextField ? actions.resolveOperators(nextField) : []
            const nextOp = nextField
              ? (getDefaultFilterOperator(nextField, nextOps) ?? "")
              : ""
            actions.updateRule(rule.id, {
              path,
              operator: nextOp,
              value: undefined,
            })
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label={actions.labels.fieldsLabel}
            className="w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            <SelectGroup>
              {fieldItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <div className="w-24 shrink-0 sm:w-28">
        <Select
          value={rule.operator}
          items={operatorItems}
          disabled={locked || !field}
          onValueChange={(nextOp) => {
            if (typeof nextOp !== "string") return
            const targetOp = getFilterOperator(operators, nextOp)
            const nextTakesValue = operatorTakesValue(targetOp)
            actions.updateRule(rule.id, {
              operator: nextOp,
              value: nextTakesValue ? rule.value : undefined,
            })
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label={actions.labels.selectCondition}
            className="w-full text-muted-foreground"
          >
            <SelectValue placeholder={actions.labels.selectCondition} />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            <SelectGroup>
              {operatorItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <div className="min-w-32 flex-1">
        <AnimatePresence mode="wait" initial={false}>
          {field && takesValue ? (
            <motion.div
              key={`${fieldPath}:${getFilterArity(operator)}`}
              initial={{ opacity: 0, x: 4 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -4 }}
              transition={ROW_SWAP}
            >
              <RuleValueEditor
                rule={rule}
                field={field}
                operator={operator}
                locked={locked}
                onChange={(value) => actions.updateRule(rule.id, { value })}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {!locked && (
        <div className="flex shrink-0 items-center gap-0.5">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={actions.labels.chipMenu(field?.label ?? "")}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <MoreHorizontalIcon aria-hidden="true" />
                </Button>
              }
            />
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => actions.duplicateNode(rule.id)}>
                <CopyIcon aria-hidden="true" />
                {actions.labels.duplicate}
              </DropdownMenuItem>
              {depth < 4 && (
                <DropdownMenuItem
                  onClick={() => actions.wrapNodeInGroup(rule.id)}
                >
                  <FolderPlusIcon aria-hidden="true" />
                  {actions.labels.wrapInGroup}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => actions.removeNode(rule.id)}
              >
                <Trash2Icon aria-hidden="true" />
                {actions.labels.remove}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={actions.labels.remove}
            onClick={() => actions.removeNode(rule.id)}
            className="text-muted-foreground transition-colors hover:text-destructive"
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      )}
    </motion.div>
  )
}

/** 递归渲染规则分组，支持任意深度嵌套 AND/OR 树和平滑增删动画。 */
function RuleGroupView<V, O>({
  group,
  depth,
  locked,
  pickableFields,
  onAddRule,
  onAddGroup,
}: {
  group: FilterGroupNode<V>
  depth: number
  locked: boolean
  pickableFields: { path: string[]; field: FilterField<V, O> }[]
  onAddRule: (path?: string[], parentId?: string) => void
  onAddGroup: (parentId?: string) => void
}) {
  const actions = useFilterActions<V, O>()
  const isRoot = depth === 0

  return (
    <motion.div
      layout="position"
      initial={isRoot ? false : { opacity: 0, y: -4, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: -8, scale: 0.99 }}
      transition={ROW_SWAP}
      className={cn(
        "flex min-w-0 flex-col gap-2",
        !isRoot &&
          "rounded-lg border border-l-2 border-border/80 border-l-foreground/25 bg-muted/25 p-2.5"
      )}
    >
      {!isRoot && (
        <div className="flex items-center justify-between gap-2">
          <CombinatorSwitch
            groupId={group.id}
            value={group.combinator}
            disabled={locked}
            onChange={(combinator) =>
              actions.setCombinator(group.id, combinator)
            }
          />
          {!locked && (
            <div className="flex items-center gap-0.5">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={actions.labels.ungroup}
                title={actions.labels.ungroup}
                onClick={() => actions.unwrapGroup(group.id)}
                className="text-muted-foreground hover:text-foreground"
              >
                <UngroupIcon aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={actions.labels.removeGroup}
                title={actions.labels.removeGroup}
                onClick={() => actions.removeNode(group.id)}
                className="text-muted-foreground transition-colors hover:text-destructive"
              >
                <Trash2Icon aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-1.5">
        <AnimatePresence initial={false}>
          {group.rules.map((node, idx) =>
            isFilterGroup(node) ? (
              <RuleGroupView
                key={node.id}
                group={node}
                depth={depth + 1}
                locked={locked}
                pickableFields={pickableFields}
                onAddRule={onAddRule}
                onAddGroup={onAddGroup}
              />
            ) : (
              <RuleRow
                key={node.id}
                rule={node}
                index={idx}
                groupId={group.id}
                combinator={group.combinator}
                depth={depth}
                locked={locked}
                pickableFields={pickableFields}
              />
            )
          )}
        </AnimatePresence>
      </div>

      {!locked && (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2",
            isRoot && group.rules.length > 0 && "border-t border-border/60 pt-2"
          )}
        >
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                onAddRule(undefined, isRoot ? undefined : group.id)
              }
            >
              <PlusIcon aria-hidden="true" />
              {actions.labels.addCondition}
            </Button>
            {depth < 4 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onAddGroup(isRoot ? undefined : group.id)}
                className="text-muted-foreground hover:text-foreground"
              >
                <FolderPlusIcon aria-hidden="true" />
                {actions.labels.addConditionGroup}
              </Button>
            )}
          </div>
          {isRoot && group.rules.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => actions.clearQuery()}
              className="text-muted-foreground transition-colors hover:text-destructive"
            >
              <Trash2Icon aria-hidden="true" />
              {actions.labels.clearAll}
            </Button>
          )}
        </div>
      )}
    </motion.div>
  )
}

/** 灵动规则构建器：空态提供字段快捷胶囊一键起手，行增删与分组切换全链路平滑过渡。 */
export function RuleFilterBuilder<V = unknown, O = unknown>() {
  const actions = useFilterActions<V, O>()
  const { query } = useFilterState<V>()
  const locked = isFilterLocked(actions)
  const { pickableFields, addRuleFor, addGroupWithRule } = useRuleMutators<
    V,
    O
  >()
  const [quickExpanded, setQuickExpanded] = useState(false)
  const visibleQuickFields = quickExpanded
    ? pickableFields
    : pickableFields.slice(0, 5)
  const hasMoreFields = pickableFields.length > 5 && !quickExpanded

  return (
    <AnimatePresence mode="wait" initial={false}>
      {query.rules.length === 0 ? (
        <motion.div
          key="empty"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={ROW_SWAP}
          className="flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              选择字段快速添加筛选条件，默认匹配{actions.labels.builderEmpty}
            </span>
            {!locked && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => addGroupWithRule()}
                className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
              >
                <FolderPlusIcon aria-hidden="true" />
                {actions.labels.addConditionGroup}
              </Button>
            )}
          </div>
          {!locked && (
            <div className="flex flex-wrap items-center gap-1.5">
              {visibleQuickFields.map((entry) => (
                <Button
                  key={joinFilterPath(entry.path)}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => addRuleFor(entry.path)}
                  className="font-normal"
                >
                  <PlusIcon
                    className="text-muted-foreground"
                    aria-hidden="true"
                  />
                  {entry.field.label}
                </Button>
              ))}
              {hasMoreFields && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setQuickExpanded(true)}
                  className="text-xs text-muted-foreground"
                >
                  更多字段…
                </Button>
              )}
            </div>
          )}
        </motion.div>
      ) : (
        <motion.div
          key="active"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={ROW_SWAP}
          className="min-w-0"
        >
          <RuleGroupView
            group={query}
            depth={0}
            locked={locked}
            pickableFields={pickableFields}
            onAddRule={addRuleFor}
            onAddGroup={addGroupWithRule}
          />
        </motion.div>
      )}
    </AnimatePresence>
  )
}
