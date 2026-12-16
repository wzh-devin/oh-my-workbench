import { AlertCircleIcon } from "lucide-react"

import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"

/** 数据区域的行内错误，带重试。 */
export function RegionError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <Alert variant="destructive">
      <AlertCircleIcon aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
      <AlertAction>
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          重试
        </Button>
      </AlertAction>
    </Alert>
  )
}
