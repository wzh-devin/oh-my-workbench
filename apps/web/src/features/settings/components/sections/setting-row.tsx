import type { ReactNode } from "react"
import {
  Field,
  FieldContent,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { cn } from "@/lib/utils"

/** macOS 设置风格行：左侧简洁文字标签，右侧控件对齐，行间以细线分隔。 */
export function SettingRow({
  title,
  labelFor,
  children,
  last,
}: {
  title: ReactNode
  icon?: ReactNode
  labelFor?: string
  children: ReactNode
  last?: boolean
}) {
  return (
    <Field
      orientation="responsive"
      className={cn(
        "gap-2.5 px-4 py-3 transition-colors hover:bg-muted/25 @sm/field-group:grid @sm/field-group:grid-cols-[10rem_minmax(0,1fr)] @sm/field-group:items-center @sm/field-group:gap-4",
        !last && "border-b border-border/60"
      )}
    >
      <div className="min-w-0 @sm/field-group:self-center">
        {labelFor ? (
          <FieldLabel htmlFor={labelFor} className="truncate font-normal">
            {title}
          </FieldLabel>
        ) : (
          <FieldTitle className="truncate font-normal">{title}</FieldTitle>
        )}
      </div>
      <FieldContent className="min-w-0">
        <div className="flex w-full min-w-0 items-center justify-end">
          {children}
        </div>
      </FieldContent>
    </Field>
  )
}
