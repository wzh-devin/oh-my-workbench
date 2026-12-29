import type {
  FilterField,
  FilterEditorProps,
} from "@workbench/rules-react/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { buildMailFields } from "../model/filters"
import type { MailAccount } from "../model/model"

/** 使用本地日期控件，提交时转为带时区的时间戳。 */
function MailTimeEditor({
  value,
  onValueChange,
  commit,
  cancel,
}: FilterEditorProps) {
  const text = typeof value === "string" ? value : ""
  const date = text ? new Date(text) : null
  const valid = date && !Number.isNaN(date.getTime())
  const local = valid
    ? new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 19)
    : ""
  return (
    <div className="flex flex-col gap-3 p-3">
      <Input
        type="datetime-local"
        step="1"
        aria-label="条件收件时间"
        placeholder="选择收件时间"
        value={local}
        onChange={(event) =>
          onValueChange(
            event.target.value ? new Date(event.target.value).toISOString() : ""
          )
        }
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={cancel}>
          取消
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!valid}
          onClick={() => commit(text)}
        >
          应用
        </Button>
      </div>
    </div>
  )
}

/** 账户选项和本地时间控件随当前会话提供。 */
export const mailFilterFields = (accounts: MailAccount[]): FilterField[] =>
  buildMailFields({
    accountId: {
      options: accounts.map((a) => ({ value: a.id, label: a.name })),
    },
    receivedAt: {
      editor: MailTimeEditor,
      valueText: ({ value }) =>
        typeof value === "string"
          ? new Date(value).toLocaleString("zh-CN", { hour12: false })
          : "选择收件时间",
    },
  })
