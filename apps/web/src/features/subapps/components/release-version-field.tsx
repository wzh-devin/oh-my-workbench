import { useId, type RefObject } from "react"
import { CircleHelpIcon } from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog"

import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { releaseVersionPattern } from "../model/types"

/** 仅创建制品时填写版本号，配置变更沿用原版本。 */
export function ReleaseVersionField({
  value,
  label = "版本号",
  onChange,
  disabled,
}: {
  value: string
  label?: string
  onChange: (value: string) => void
  disabled: boolean
}) {
  const id = useId()
  const invalid = !releaseVersionPattern.test(value)
  return (
    <Field data-invalid={invalid}>
      <div className="flex items-center gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Popover>
          <PopoverTrigger
            openOnHover
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="text-muted-foreground"
                aria-label="查看版本号说明"
              />
            }
          >
            <CircleHelpIcon aria-hidden />
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            className="max-w-[calc(100vw-2rem)]"
          >
            <PopoverTitle>应用版本号</PopoverTitle>
            <PopoverDescription>
              默认在最高版本的末位加
              1，可改为未使用的版本号。相同的构建产物会复用已有版本，只改配置时版本号保持不变。
            </PopoverDescription>
          </PopoverContent>
        </Popover>
      </div>
      <Input
        id={id}
        name="releaseVersion"
        className="font-mono"
        autoComplete="off"
        spellCheck={false}
        required
        disabled={disabled}
        value={value}
        placeholder="v1.0.0"
        aria-invalid={invalid}
        aria-describedby={invalid ? id + "-error" : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid && (
        <FieldError id={id + "-error"}>
          请按 v1.0.0 格式填写，每段最多 9 位数字
        </FieldError>
      )}
    </Field>
  )
}

/** 仅构建与手动导入共用版本确认框，提交成功前由调用方控制关闭时机。 */
export function ReleaseVersionDialog({
  title,
  action,
  version,
  onChange,
  busy,
  finalFocus,
  onSubmit,
}: {
  title: string
  action: string
  version?: string
  onChange: (value?: string) => void
  busy: boolean
  finalFocus?: RefObject<HTMLButtonElement | null>
  onSubmit: (version: string) => void
}) {
  return (
    <Dialog
      open={version !== undefined}
      onOpenChange={(open) => {
        if (!open && !busy) onChange(undefined)
      }}
    >
      <DialogContent finalFocus={finalFocus} showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            只登记新版本，不会切换当前部署。
          </DialogDescription>
        </DialogHeader>
        {version !== undefined && (
          <ReleaseVersionField
            value={version}
            onChange={onChange}
            disabled={busy}
          />
        )}
        <DialogFooter>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onChange(undefined)}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy || !version || !releaseVersionPattern.test(version)}
            onClick={() => version && onSubmit(version)}
          >
            {busy ? "提交中…" : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
