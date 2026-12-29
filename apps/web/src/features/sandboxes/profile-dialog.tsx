import { useId, useRef, useState, type FormEvent } from "react"
import { SandboxHelp } from "@/features/agent/workspace/components/sandbox-help"
import {
  ChevronDownIcon,
  FlaskConicalIcon,
  PlusIcon,
  Settings2Icon,
} from "lucide-react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import {
  SandboxEnvironmentFields,
  readSandboxEnvironment,
} from "@/features/agent/workspace/components/workspace-environment-dialog"
import type {
  SandboxProfile,
  ImageGrant,
} from "@/features/agent/workspace/api/workspace-api"
import { sandboxApi, type Environment } from "./sandbox-api"

export type ProfileDraft = {
  profile?: SandboxProfile
  name: string
  environment: Environment
}

/** Run the current form in an empty sandbox without saving it or opening workspace files. */
export function ProfileDialog({
  draft,
  images,
  managed,
  close,
  onSaved,
}: {
  draft: ProfileDraft
  images: string[]
  managed: ImageGrant[]
  close: () => void
  onSaved: () => void
}) {
  const id = useId()
  const [image, setImage] = useState(draft.environment.image ?? "")
  const [output, setOutput] = useState<string>()
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const probe = useRef<AbortController | null>(null)
  const unavailable = !!image && !images.includes(image)

  /** Invalidate the last trial result when the template changes. */
  function clearFeedback() {
    setError("")
    setOutput(undefined)
  }

  /** Both operations use the same validation and serialization as live workspace and build settings. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || testing) return
    const form = new FormData(event.currentTarget)
    const test =
      (event.nativeEvent as SubmitEvent).submitter?.id === id + "-test"
    setError("")
    try {
      const env = readSandboxEnvironment(form, image)
      if (test) {
        setTesting(true)
        setOutput(undefined)
        probe.current = new AbortController()
        const result = await sandboxApi.probe(env, probe.current.signal)
        setOutput(result.output)
      } else {
        const name = String(form.get("name")).trim()
        if (!name) throw new Error("请填写模板名称")
        setSaving(true)
        await sandboxApi.save(name, env, draft.profile)
        toast.success("已保存环境模板")
        onSaved()
        close()
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError"))
        setError(err instanceof Error ? err.message : "操作失败，请重试")
    } finally {
      setSaving(false)
      setTesting(false)
      probe.current = null
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          probe.current?.abort()
          close()
        }
      }}
    >
      <DialogContent
        className="max-h-dvh overflow-y-auto sm:max-w-lg"
        showCloseButton={!saving}
      >
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>
              {draft.profile
                ? "编辑模板 · v" + draft.profile.version
                : "新建模板"}
            </DialogTitle>
            <SandboxHelp label="查看环境模板说明" title="环境模板">
              工作区和应用构建可套用这组沙箱启动配置。试运行使用空目录，结束后自动回收。
            </SandboxHelp>
          </div>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={submit}
          onChange={clearFeedback}
        >
          <fieldset className="grid min-w-0 gap-3" disabled={saving || testing}>
            <div className="grid gap-1.5">
              <Label htmlFor={id}>模板名称</Label>
              <Input
                id={id}
                name="name"
                autoComplete="off"
                maxLength={64}
                placeholder="例如 前端构建"
                defaultValue={draft.name}
              />
            </div>
            <SandboxEnvironmentFields
              images={images}
              managed={managed}
              environment={draft.environment}
              image={image}
              setImage={(value) => {
                setImage(value)
                clearFeedback()
              }}
            />
          </fieldset>
          {output !== undefined && (
            <div
              role="status"
              className="grid min-w-0 gap-1 motion-safe:animate-in motion-safe:duration-200 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)] motion-safe:fade-in-0"
            >
              <span className="font-medium">试运行通过</span>
              <pre className="bg-muted p-3 text-xs break-all whitespace-pre-wrap">
                {output}
              </pre>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="submit"
              id={id + "-test"}
              size="sm"
              variant="outline"
              disabled={saving || testing || unavailable}
            >
              <FlaskConicalIcon aria-hidden="true" />
              {testing ? "试运行中…" : "试运行"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => {
                probe.current?.abort()
                close()
              }}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={saving || testing || unavailable}
            >
              {saving ? "保存中…" : draft.profile ? "保存新版本" : "保存模板"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Register images from the toolbar or preview and edit descriptions from a card's help icon. */
export function ImageActions({
  grant,
  busy,
  onSaved,
}: {
  grant?: ImageGrant
  busy?: boolean
  onSaved: () => void
}) {
  const id = useId()
  const note = useRef<HTMLTextAreaElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  /** Submit only the pinned identity when editing so a note cannot change the image. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setError("")
    setSaving(true)
    try {
      const form = new FormData(event.currentTarget)
      const description = String(form.get("description")).trim()
      if (grant) {
        await sandboxApi.describe(grant, description)
      } else {
        await sandboxApi.register(String(form.get("image")).trim(), description)
      }
      toast.success(grant ? "已保存镜像描述" : "已添加自定义镜像")
      setOpen(false)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {grant ? (
        <SandboxHelp
          ref={trigger}
          title={grant.name}
          label={`${grant.description ? "编辑描述" : "添加描述"} · ${grant.name}`}
          disabled={busy}
          openOnHover={!open}
          onEdit={() => {
            setError("")
            setOpen(true)
          }}
        >
          {grant.description || "点击添加描述"}
        </SandboxHelp>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            ref={trigger}
            render={<Button type="button" size="sm" variant="outline" />}
          >
            <Settings2Icon aria-hidden />
            <span className="max-[360px]:sr-only">高级配置</span>
            <ChevronDownIcon aria-hidden className="max-[360px]:hidden" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-max">
            <DropdownMenuItem
              onClick={() => {
                setError("")
                setOpen(true)
              }}
            >
              <PlusIcon aria-hidden />
              添加自定义镜像
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!saving) setOpen(next)
        }}
      >
        <DialogContent
          className="max-h-dvh overflow-y-auto sm:max-w-md"
          showCloseButton={!saving}
          initialFocus={grant ? note : input}
          finalFocus={trigger}
        >
          <DialogHeader>
            <div className="flex items-center gap-1">
              <DialogTitle>
                {grant ? "编辑镜像描述" : "添加自定义镜像"}
              </DialogTitle>
              {!grant && (
                <SandboxHelp label="查看自定义镜像说明" title="自定义镜像">
                  只添加节点上已有的可信 Linux 镜像。Agent
                  和构建任务能读取镜像文件，请勿使用含密钥的镜像。 镜像需支持非
                  root 用户、/bin/sh 和 sleep，构建还需 tar。
                  添加后固定镜像摘要，不会自动拉取或更新。
                </SandboxHelp>
              )}
            </div>
            <DialogDescription
              className={grant ? "font-mono text-xs wrap-anywhere" : "sr-only"}
            >
              {grant
                ? grant.name
                : "从当前节点添加可信的本地 Linux 镜像，供 Agent 和构建任务使用。"}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="grid min-w-0 gap-4">
            {!grant && (
              <div className="grid min-w-0 gap-1.5">
                <Label htmlFor={id + "-image"}>镜像名称和标签</Label>
                <Input
                  ref={input}
                  id={id + "-image"}
                  name="image"
                  required
                  maxLength={255}
                  placeholder="node:22-alpine"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  readOnly={saving}
                  onChange={() => setError("")}
                  aria-invalid={!!error}
                  aria-describedby={error ? id + "-error" : undefined}
                />
              </div>
            )}
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor={id + "-description"}>镜像描述</Label>
              <Textarea
                ref={note}
                id={id + "-description"}
                name="description"
                maxLength={160}
                placeholder="例如，预装 Node.js 22，用于前端构建"
                defaultValue={grant?.description}
                readOnly={saving}
                onChange={() => setError("")}
                aria-describedby={error ? id + "-error" : undefined}
              />
              {error && (
                <p
                  id={id + "-error"}
                  role="alert"
                  className="text-xs wrap-anywhere text-destructive"
                >
                  {error}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={saving}
              >
                取消
              </Button>
              <Button type="submit" disabled={saving} aria-live="polite">
                {saving ? "保存中…" : grant ? "保存" : "添加镜像"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
