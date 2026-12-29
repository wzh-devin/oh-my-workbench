import type { ReactNode } from "react"
import { IconTile } from "@/components/reui/icon-tile"
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field"
import { FieldHelp } from "./field-help"

/** 让标题、帮助和控件始终在同一行，状态在窄屏可换到标题下方。 */
export function SettingRow({
  title,
  labelFor,
  icon,
  help,
  status,
  children,
}: {
  title: string
  icon: ReactNode
  labelFor?: string
  help: string
  status?: ReactNode
  children: ReactNode
}) {
  return (
    <Field orientation="horizontal" className="gap-3">
      <IconTile size="sm" variant="frame" aria-hidden="true">
        {icon}
      </IconTile>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex items-center gap-0.5">
          {labelFor ? (
            <FieldLabel htmlFor={labelFor} className="cursor-pointer">
              {title}
            </FieldLabel>
          ) : (
            <FieldTitle>{title}</FieldTitle>
          )}
          <FieldHelp label={title}>{help}</FieldHelp>
        </div>
        {status}
      </div>
      {children}
    </Field>
  )
}
