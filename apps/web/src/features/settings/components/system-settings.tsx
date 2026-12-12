import { useId } from "react"
import { RefreshCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/features/auth/hooks/auth-context"
import { cn } from "@/lib/utils"
import { useSystemSettings } from "../hooks/use-system-settings"
import { SettingGroup } from "./sections/setting-group"
import { SettingRow } from "./sections/setting-row"
import { SettingsSection } from "./sections/settings-section"

/** 管理员系统服务配置分组。 */
function SystemSettingsForm() {
  const { setting, draft, status, pending, reload, update, save } =
    useSystemSettings()
  const id = useId()
  const loading = status === "loading" && !setting

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      className="flex flex-col gap-3"
      aria-busy={status === "loading" || pending}
    >
      <SettingsSection
        title="系统服务"
        action={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={status === "loading" || pending}
            onClick={reload}
          >
            <RefreshCwIcon
              className={cn("size-3", status === "loading" && "animate-spin")}
              aria-hidden="true"
            />
            {status === "error" ? "重试" : "刷新"}
          </Button>
        }
      >
        <SettingGroup legend="系统配置">
          <SettingRow title="转换服务地址" labelFor={`${id}-converter`}>
            {loading ? (
              <Skeleton
                className="h-8 w-full rounded-lg"
                role="status"
                aria-label="正在读取转换服务地址"
              />
            ) : (
              <Input
                id={`${id}-converter`}
                type="url"
                placeholder="输入转换服务地址"
                value={draft.converterUrl}
                required
                maxLength={2048}
                disabled={status !== "ready" || pending}
                onChange={(event) => update("converterUrl", event.target.value)}
              />
            )}
          </SettingRow>
          <SettingRow title="推送联系地址" labelFor={`${id}-push`} last>
            {loading ? (
              <Skeleton
                className="h-8 w-full rounded-lg"
                role="status"
                aria-label="正在读取推送联系地址"
              />
            ) : (
              <Input
                id={`${id}-push`}
                placeholder="输入推送联系地址"
                value={draft.pushSubject}
                maxLength={2048}
                disabled={status !== "ready" || pending}
                onChange={(event) => update("pushSubject", event.target.value)}
              />
            )}
          </SettingRow>
        </SettingGroup>
      </SettingsSection>

      <div className="flex justify-end">
        <Button
          type="submit"
          size="sm"
          disabled={status !== "ready" || pending}
        >
          {pending && <Spinner className="size-3.5" />}
          {pending ? "保存中…" : "保存"}
        </Button>
      </div>
    </form>
  )
}

/** 权限判断在表单挂载前完成，普通用户不请求系统配置。 */
export function SystemSettings() {
  const { user } = useAuth()
  return user?.isAdmin ? <SystemSettingsForm /> : null
}
