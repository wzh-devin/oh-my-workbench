import { useId, useMemo, useState, type FormEvent } from "react"
import {
  CalendarIcon,
  CalendarClockIcon,
  CheckCheckIcon,
  FlagIcon,
  ListTodoIcon,
  TagsIcon,
  TextSearchIcon,
} from "lucide-react"
import { toast } from "sonner"
import { RuleFilters } from "@workbench/rules-react"
import type {
  FilterEditorProps,
  FilterField,
} from "@workbench/rules-react/types"
import { createFilterQuery } from "@workbench/rules-react/query"
import { Button } from "@/components/ui/button"
import { ViewFormDialog } from "@/components/shared/view-form-dialog"
import { Choice } from "@/features/workbench/components/components"
import { useTodos, saveTodoView } from "../model/store"
import {
  TODO_SORT,
  TODO_SORT_LABELS,
  type TodoView,
  type TodoPriority,
} from "../model/configuration"
import {
  DATE_PRESETS,
  queryToRule,
  ruleToQuery,
  buildTodoFields,
} from "../model/view-rules"
import { TODO_FILTER_LABELS } from "../model/filter-labels"
import { TodoDatePicker } from "./todo-date-picker"
import { ViewIconPicker } from "./view-icons"

/** 日期条件保存绝对日历日或上下文名称，跨天时无需改写规则。 */
function RuleDateEditor({
  value,
  onValueChange,
  commit,
  cancel,
  autoFocusProps,
}: FilterEditorProps) {
  const id = useId(),
    text = typeof value === "string" ? value : "",
    preset = DATE_PRESETS.some((p) => p.value === text)
  return (
    <div className="flex flex-col gap-3 p-3">
      <Choice
        value={preset ? text : "date"}
        onChange={(v) => onValueChange(v === "date" ? "" : v)}
        options={[...DATE_PRESETS, { value: "date", label: "指定日期" }]}
        label="日期范围"
      />
      {!preset && (
        <TodoDatePicker
          id={id}
          value={text}
          onChange={onValueChange}
          label="条件日期"
        />
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={cancel}>
          取消
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!text}
          onClick={() => commit(text)}
          {...autoFocusProps}
        >
          应用
        </Button>
      </div>
    </div>
  )
}

/** 所有视图编辑器共用同一份字段和稳定选项，优先级改名不改变引用。 */
export const todoRuleFields = (
  lists: { id: string; name: string }[],
  priorities: TodoPriority[]
): FilterField[] => {
  const dateField: Pick<FilterField, "editor" | "valueText" | "renderValue"> = {
    editor: RuleDateEditor,
    valueText: ({ value }) =>
      DATE_PRESETS.find((p) => p.value === value)?.label ??
      String(value || "选择日期"),
    renderValue: ({ value }) =>
      DATE_PRESETS.find((p) => p.value === value)?.label ??
      String(value || "选择日期"),
  }
  return buildTodoFields({
    done: { icon: <CheckCheckIcon aria-hidden="true" />, searchable: false },
    listId: {
      icon: <ListTodoIcon aria-hidden="true" />,
      options: lists.map((l) => ({ value: l.id, label: l.name })),
    },
    priority: {
      icon: <FlagIcon aria-hidden="true" />,
      searchable: false,
      options: priorities.map((p) => ({
        value: String(p.value),
        label: p.name,
        icon: (
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full border border-foreground/20"
            style={{ backgroundColor: p.color }}
          />
        ),
      })),
    },
    tags: { icon: <TagsIcon aria-hidden="true" /> },
    text: { icon: <TextSearchIcon aria-hidden="true" /> },
    plannedFor: {
      ...dateField,
      icon: <CalendarClockIcon aria-hidden="true" />,
    },
    dueDate: { ...dateField, icon: <CalendarIcon aria-hidden="true" /> },
  })
}

/** 规则、图标与排序一次保存，临时搜索不会写回视图。 */
export function ViewDialog({
  source,
  onClose,
  onSaved,
}: {
  source?: TodoView
  onClose: () => void
  onSaved: (view: TodoView) => void
}) {
  const { data, busyIds } = useTodos()
  const [name, setName] = useState(source?.name ?? "")
  const [icon, setIcon] = useState<TodoView["icon"]>(
    source?.icon ?? "list-todo"
  )
  const [query, setQuery] = useState(() =>
    source ? ruleToQuery(source.filterQuery) : createFilterQuery()
  )
  const [sort, setSort] = useState(source?.sort ?? TODO_SORT.DUE)
  const [editing, setEditing] = useState(source)
  const latest = data.todoViews.find((view) => view.id === editing?.id)
  const conflict = latest && latest.version !== editing?.version
  /** 用户明确重载后才替换冲突草稿，避免后台更新覆盖正在编辑的内容。 */
  const reload = () => {
    if (!latest) return
    setName(latest.name)
    setIcon(latest.icon)
    setQuery(ruleToQuery(latest.filterQuery))
    setSort(latest.sort)
    setEditing(latest)
  }
  const fields = useMemo(
    () => todoRuleFields(data.todoLists, data.todoPriorities),
    [data.todoLists, data.todoPriorities]
  )
  const pending =
    busyIds.includes("import") ||
    busyIds.includes(source ? `view:${source.id}` : "view:create")
  /** 转换完整规则后再提交，服务端错误保留当前草稿。 */
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      if (!name.trim()) throw new Error("请输入视图名称")
      const saved = await saveTodoView(
        {
          name: name.trim(),
          icon,
          filterQuery: queryToRule(query),
          sort,
        },
        editing
      )
      if (saved) {
        toast.success(source ? "视图已更新" : "视图已创建")
        onSaved(saved)
        onClose()
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "规则格式不正确")
    }
  }
  return (
    <ViewFormDialog
      editing={!!source}
      pending={pending}
      name={name}
      onNameChange={setName}
      namePlaceholder="例如：本周工作"
      onSubmit={submit}
      onClose={onClose}
      icons={
        <ViewIconPicker value={icon} onChange={setIcon} disabled={pending} />
      }
      rules={
        <RuleFilters
          mode="inline"
          fields={fields}
          query={query}
          onQueryChange={setQuery}
          disabled={pending}
          labels={TODO_FILTER_LABELS}
        />
      }
      sort={
        <Choice
          value={sort}
          onChange={(v) => setSort(v as TodoView["sort"])}
          options={Object.entries(TODO_SORT_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
          label="视图排序"
          disabled={pending}
        />
      }
      recoveryAction={
        conflict && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={reload}
          >
            重新加载
          </Button>
        )
      }
    />
  )
}
