import { Fragment, useEffect, useId, useState, type FormEvent } from "react"
import {
  BoxIcon,
  CpuIcon,
  LayersIcon,
  MemoryStickIcon,
  WifiOffIcon,
} from "lucide-react"
import { toast } from "sonner"
import { OptionSelect } from "@/components/shared/option-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Skeleton } from "@/components/ui/skeleton"
import { imageDescription } from "../model/sandbox-images"
import { SandboxHelp } from "./sandbox-help"
import { EnvironmentVariables, readVariables } from "./sandbox-variables"
import {
  workspaceApi,
  type SandboxSettings,
  type SandboxProfile,
} from "../api/workspace-api"

type Props = {
  workspace: { id: string; name: string }
  onClose: () => void
  onSaved: () => void
}

/** Edit the next launch without interrupting an existing service by default. */
export function WorkspaceEnvironmentDialog({
  workspace,
  onClose,
  onSaved,
}: Props) {
  const id = useId()
  const [open, setOpen] = useState(true)
  const [settings, setSettings] = useState<SandboxSettings>()
  const [revision, setRevision] = useState(0)
  const [image, setImage] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    workspaceApi
      .environment(workspace.id, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setSettings(data)
        setImage(data.environment.image ?? "")
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message)
      })
    return () => controller.abort()
  }, [workspace.id, revision])

  /** Reload both the active instance and CAS version after a conflict. */
  function reload() {
    setSettings(undefined)
    setError("")
    setRevision((value) => value + 1)
  }

  /** Save the selected launch settings and stop only the instance explicitly confirmed. */
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!settings || saving) return
    const form = new FormData(event.currentTarget)
    setSaving(true)
    setError("")
    const stop = form.has("stop") ? settings.active : undefined
    try {
      await workspaceApi.saveEnvironment(
        workspace.id,
        settings.version,
        readSandboxEnvironment(form, image),
        stop
      )
      toast.success("已保存，下次启动沙箱时生效")
      onSaved()
      setOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "环境保存失败，请重试")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) setOpen(next)
      }}
      onOpenChangeComplete={(next) => {
        // Keep the portal mounted until the standard dialog exit animation completes.
        if (!next) onClose()
      }}
    >
      <DialogContent
        className="max-h-dvh overflow-y-auto sm:max-w-md"
        showCloseButton={!saving}
      >
        <DialogHeader className="min-w-0">
          <div className="flex items-center gap-1">
            <DialogTitle>沙箱环境</DialogTitle>
            <SandboxHelp label="查看沙箱环境说明" title={workspace.name}>
              保存后，配置将在此工作区下次启动沙箱时生效。
              {settings?.active &&
                "当前实例会继续使用原配置，除非勾选停止。停止后工作区文件会保留。"}
            </SandboxHelp>
          </div>
          <DialogDescription className="sr-only">
            {workspace.name}，下次启动沙箱时生效。
          </DialogDescription>
        </DialogHeader>
        {!settings && !error && (
          <div
            role="status"
            aria-label="正在读取沙箱环境"
            className="grid gap-3"
          >
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-16" />
          </div>
        )}
        {settings && (
          <form
            id={id}
            onSubmit={save}
            onChange={() => setError("")}
            className="grid min-w-0 gap-4"
          >
            <fieldset disabled={saving} className="grid min-w-0 gap-4">
              <SandboxEnvironmentFields
                profiles={settings.profiles}
                images={settings.images}
                managed={settings.managed}
                environment={settings.environment}
                image={image}
                setImage={setImage}
              />
              {settings.active && (
                <div className="border-t pt-4">
                  <Label>
                    <Checkbox name="stop" />
                    保存后停止当前实例及其任务
                  </Label>
                </div>
              )}
            </fieldset>
          </form>
        )}
        {error && (
          <div className="flex items-center justify-between gap-2" role="alert">
            <span className="text-sm text-destructive">{error}</span>
            <Button type="button" variant="outline" size="sm" onClick={reload}>
              {settings ? "重新加载" : "重试"}
            </Button>
          </div>
        )}
        <DialogFooter>
          <DialogClose
            render={
              <Button type="button" variant="outline" disabled={saving} />
            }
          >
            取消
          </DialogClose>
          {settings && (
            <Button
              type="submit"
              form={id}
              disabled={saving || (!!image && !settings.images.includes(image))}
            >
              {saving ? "保存中…" : "保存"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Parse the same non-secret launch options for workspace leases and isolated builds. */
export function readSandboxEnvironment(
  form: FormData,
  image: string
): SandboxSettings["environment"] {
  return {
    image,
    cpuMilli: Number(form.get("cpu")),
    memoryMiB: Number(form.get("memory")),
    env: readVariables(form),
    offline: form.has("offline"),
  }
}

/** Share approved tool choices and limits without coupling build settings to workspace leases. */
export function SandboxEnvironmentFields({
  images,
  managed,
  profiles,
  environment: initial,
  image,
  setImage,
}: {
  profiles?: SandboxProfile[]
  images: string[]
  managed: SandboxSettings["managed"]
  environment: SandboxSettings["environment"]
  image: string
  setImage: (value: string) => void
}) {
  const id = useId()
  const [preset, setPreset] = useState<SandboxProfile>()
  const environment = preset?.environment ?? initial
  return (
    <>
      {profiles && profiles.length > 0 && (
        <div className="grid min-w-0 gap-1.5">
          <div className="flex items-center gap-1">
            <Label htmlFor={id + "-preset"}>
              <LayersIcon
                aria-hidden
                className="size-4 text-muted-foreground"
              />
              套用环境模板
            </Label>
            <SandboxHelp label="查看套用模板说明" title="套用环境模板">
              套用后可继续修改，模板更新不会覆盖已保存的配置。
            </SandboxHelp>
          </div>
          <OptionSelect
            id={id + "-preset"}
            label="套用环境模板"
            size="default"
            wrapLabels
            className="w-full min-w-0 *:data-[slot=select-value]:block"
            value={preset?.id ?? ""}
            options={[
              { value: "", label: "当前配置" },
              ...profiles.map((item) => ({
                value: item.id,
                label: `${item.name} · v${item.version}`,
              })),
            ]}
            onValueChange={(value) => {
              const next = profiles.find((item) => item.id === value)
              setPreset(next)
              setImage((next?.environment ?? initial).image ?? "")
            }}
          />
        </div>
      )}
      <Fragment key={preset?.id ?? "current"}>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={id + "-image"}>
            <BoxIcon aria-hidden className="size-4 text-muted-foreground" />
            工具镜像
          </Label>
          <OptionSelect
            id={id + "-image"}
            label="工具镜像"
            size="default"
            wrapLabels
            className="w-full min-w-0 *:data-[slot=select-value]:block"
            value={image}
            displayValue={image || `节点默认 · ${images[0]}`}
            options={[
              { value: "", label: "节点默认" },
              ...images.map((item) => ({
                value: item,
                label: item,
                description: imageDescription(
                  item,
                  managed.find((grant) => grant.name === item)
                ),
              })),
            ]}
            onValueChange={setImage}
          />
          {image && !images.includes(image) && (
            <p role="status" className="text-sm text-destructive">
              该镜像已停用，请重新选择。
            </p>
          )}
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={id + "-cpu"}>
              <CpuIcon aria-hidden className="size-4 text-muted-foreground" />
              CPU
            </Label>
            <InputGroup>
              <InputGroupInput
                id={id + "-cpu"}
                name="cpu"
                type="number"
                placeholder="1000"
                required
                min={100}
                max={4000}
                aria-describedby={id + "-cpu-unit"}
                defaultValue={environment.cpuMilli ?? 1000}
              />
              <InputGroupAddon
                align="inline-end"
                id={id + "-cpu-unit"}
                className="shrink-0 text-xs"
              >
                毫核
              </InputGroupAddon>
            </InputGroup>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={id + "-memory"}>
              <MemoryStickIcon
                aria-hidden
                className="size-4 text-muted-foreground"
              />
              内存
            </Label>
            <InputGroup>
              <InputGroupInput
                id={id + "-memory"}
                name="memory"
                type="number"
                placeholder="1024"
                required
                min={64}
                max={4096}
                aria-describedby={id + "-memory-unit"}
                defaultValue={environment.memoryMiB ?? 1024}
              />
              <InputGroupAddon
                align="inline-end"
                id={id + "-memory-unit"}
                className="text-xs"
              >
                MiB
              </InputGroupAddon>
            </InputGroup>
          </div>
        </div>
        <div className="grid min-w-0 gap-1 border-t pt-4">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={id + "-offline"}>
              <WifiOffIcon
                aria-hidden
                className="size-4 text-muted-foreground"
              />
              离线模式
            </Label>
            <Switch
              id={id + "-offline"}
              name="offline"
              defaultChecked={environment.offline}
            />
          </div>
          <EnvironmentVariables env={environment.env} />
        </div>
      </Fragment>
    </>
  )
}
