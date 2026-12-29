import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

/** 沿触发器边缘展开分组菜单，长选项可在菜单内换行，选中值仍保持单行。 */
export function OptionSelect<T extends string>({
  value,
  options,
  onValueChange,
  label,
  disabled,
  align = "start",
  className,
  size = "sm",
  id,
  displayValue,
  wrapLabels = false,
}: {
  value: T
  options: {
    value: T
    label: string
    description?: string
    disabled?: boolean
  }[]
  onValueChange: (value: T) => void
  label: string
  disabled?: boolean
  align?: "start" | "end"
  className?: string
  size?: "sm" | "default"
  id?: string
  displayValue?: string
  wrapLabels?: boolean
}) {
  return (
    <Select<T>
      items={options}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
    >
      <SelectTrigger
        id={id}
        size={size}
        aria-label={label}
        className={className}
      >
        <SelectValue className="truncate">{displayValue}</SelectValue>
      </SelectTrigger>
      <SelectContent align={align} alignItemWithTrigger={false}>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              disabled={option.disabled}
              className={
                wrapLabels
                  ? "*:last:min-w-0 *:last:wrap-anywhere *:last:whitespace-normal"
                  : undefined
              }
            >
              {option.description ? (
                <span className="grid min-w-0 gap-0.5">
                  <span>{option.label}</span>
                  <span className="text-xs wrap-anywhere whitespace-normal text-muted-foreground">
                    {option.description}
                  </span>
                </span>
              ) : (
                option.label
              )}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
