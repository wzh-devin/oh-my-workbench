import { useState, type ComponentType, type ReactNode } from "react"

export const RECORD_SELECTION_WIDTH = 48

type SelectionCheckbox = ComponentType<{
  "aria-label": string
  title?: string
  checked: boolean
  disabled?: boolean
  indeterminate?: boolean
  onCheckedChange: (checked: boolean) => void
}>

type SelectionMeta<T> = {
  headerTitle: string
  selectAll: ReactNode
  renderCheckbox: (record: T) => ReactNode
}

/** 表头和单元格共用稳定的渲染器，避免每次勾选时重新挂载并丢失键盘焦点。 */
function RecordSelectionCell<T>({
  column,
  row,
}: {
  column: { columnDef: { meta?: unknown } }
  row?: { original: T }
}) {
  // 各应用的 ReUI 列元数据类型独立，选择列在下方统一注入这两个字段。
  const meta = column.columnDef.meta as SelectionMeta<T>
  return row ? meta.renderCheckbox(row.original) : meta.selectAll
}

/** 让列表和网格共用本页选择，按记录 ID 保留后台刷新后仍在本页的勾选。 */
export function useRecordSelection<T extends { id: string }>(
  records: readonly T[],
  Checkbox: SelectionCheckbox,
  label: (record: T) => string
) {
  const [ids, setIds] = useState<string[]>([])
  const selected = records.filter((record) => ids.includes(record.id))
  // 查询切换时页面会撤下旧记录，立即丢弃离页 ID，避免返回原页时恢复过期选择。
  if (selected.length !== ids.length) {
    setIds(selected.map((record) => record.id))
  }
  const all = records.length > 0 && selected.length === records.length
  const selectAll = (
    <Checkbox
      aria-label="全选本页"
      title="全选本页"
      disabled={!records.length}
      checked={all}
      indeterminate={selected.length > 0 && !all}
      onCheckedChange={(checked) =>
        setIds(checked ? records.map((record) => record.id) : [])
      }
    />
  )
  /** 列表复选框与网格卡片使用同一更新入口。 */
  const toggle = (id: string, checked: boolean) => {
    setIds((current) =>
      checked ? [...current, id] : current.filter((key) => key !== id)
    )
  }
  return {
    selected,
    ids,
    selectAll,
    toggle,
    /** 操作成功或用户取消时清空选择。 */
    clear: () => setIds([]),
    column: {
      id: "select",
      size: RECORD_SELECTION_WIDTH,
      header: RecordSelectionCell<T>,
      cell: RecordSelectionCell<T>,
      meta: {
        headerTitle: "全选本页",
        selectAll,
        /** 只给选择列添加高亮标识，行内业务控件不参与选择。 */
        renderCheckbox: (record: T) => (
          <Checkbox
            data-row-select=""
            aria-label={`选择：${label(record)}`}
            checked={ids.includes(record.id)}
            onCheckedChange={(checked) => toggle(record.id, checked)}
          />
        ),
      } satisfies SelectionMeta<T>,
    },
  }
}

/** 窄屏只显示数量，读屏仍可获知完整的选择状态。 */
export function SelectionCount({ count }: { count: number }) {
  return (
    <span role="status" className="tabular-nums">
      <span className="max-sm:sr-only">已选 </span>
      {count}
      <span className="max-sm:sr-only"> 项</span>
    </span>
  )
}
