import { Link } from "react-router"
import { useId } from "react"
import { workspaceApi } from "@/features/agent/workspace/api/workspace-api"
import { OptionSelect } from "@/components/shared/option-select"
import { Field, FieldLabel } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { RegionError } from "./region-error"
import { useResource } from "../model/use-resource"

/** Only active workspaces can supply source files. Never silently choose another workspace. */
export function WorkspacePicker({
  value,
  onChange,
}: {
  value: string
  onChange: (id: string) => void
}) {
  const id = useId()
  const { data, error, reload } = useResource(
    (signal) => workspaceApi.list(signal),
    []
  )
  if (error)
    return <RegionError message={error} onRetry={() => void reload()} />
  if (!data) return <Skeleton className="h-10" aria-label="正在读取工作区" />
  if (!data.length)
    return (
      <Link className="text-sm underline" to="/agent">
        前往 Agent 创建工作区
      </Link>
    )
  const current = data.find((item) => item.id === value)
  return (
    <Field>
      <FieldLabel htmlFor={id}>源码工作区</FieldLabel>
      <OptionSelect
        id={id}
        label="源码工作区"
        className="w-full min-w-0"
        size="default"
        value={value}
        onValueChange={onChange}
        displayValue={current?.name ?? "选择工作区"}
        options={data.map((item) => ({
          value: item.id,
          label: item.name + " · " + item.rootKey,
        }))}
      />
      {value && !current && (
        <p role="status" className="text-sm text-destructive">
          工作区已归档或删除，请重新选择。
        </p>
      )}
    </Field>
  )
}
