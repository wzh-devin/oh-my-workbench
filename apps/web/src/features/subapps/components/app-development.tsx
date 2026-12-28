import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link, Navigate, useNavigate } from "react-router"
import {
  BotIcon,
  FileCodeIcon,
  PlayIcon,
  Settings2Icon,
  SquareIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription,
  CardAction,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { workspaceApi } from "@/features/agent/workspace/api/workspace-api"
import { chatApi } from "@/features/agent/workspace/api/chat-api"
import {
  WorkspaceEnvironmentDialog,
  SandboxEnvironmentFields,
  readSandboxEnvironment,
} from "@/features/agent/workspace/components/workspace-environment-dialog"
import { useResource } from "../model/use-resource"
import { subAppsApi } from "../api/subapps-api"
import { ReleaseVersionField } from "./release-version-field"
import {
  releaseVersionPattern,
  VERSION_TAB,
  type Release,
  type SubAppDetail,
} from "../model/types"
import { stripAnsi } from "../model/format"
import { useAppContext } from "./app-detail-layout"
import { RegionError } from "./region-error"
import { WorkspacePicker } from "./workspace-picker"
import { SourceEditor } from "./source-editor"

/** Reset draft settings on a confirmed version change, never on a health refresh. */
export function AppDevelopment() {
  const { app, reload } = useAppContext()
  if (app.catalogReleaseId || app.system)
    return <Navigate to={`/apps/${app.id}`} replace />
  return (
    <ProjectPanel key={app.id + "-" + app.version} app={app} reload={reload} />
  )
}

/** Keep source editing and builds separate, with releases linked from the source card. */
function ProjectPanel({
  app,
  reload,
}: {
  app: SubAppDetail
  reload: () => Promise<void>
}) {
  const navigate = useNavigate()
  const project = app.project
  const [root, setRoot] = useState(project?.root ?? ".")
  const [workspace, setWorkspace] = useState(project?.workspaceId ?? "")
  const [command, setCommand] = useState(project?.command ?? "")
  const [image, setImage] = useState(project?.environment.image ?? "")
  const [dirty, setDirty] = useState(!project)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [configuring, setConfiguring] = useState(false)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState("")
  const [logs, setLogs] = useState("")
  const [building, setBuilding] = useState(false)
  const [version, setVersion] = useState<string>()
  const releaseVersion = version ?? app.nextReleaseVersion
  const [release, setRelease] = useState<Release>()
  const running = useRef<AbortController | null>(null)
  const requestId = useRef("")
  const pending = saving || building
  const usesSandbox = Boolean(command.trim())
  const environment = useResource(
    (signal) =>
      workspace && usesSandbox
        ? workspaceApi.environment(workspace, signal)
        : Promise.resolve(null),
    [workspace, usesSandbox]
  )
  const unavailable =
    usesSandbox &&
    (!!environment.error ||
      !environment.data ||
      (!!image && !environment.data.images.includes(image)))
  useEffect(() => () => running.current?.abort(), [])

  /** Create a session bound to the saved workspace without changing the Agent default. */
  async function develop() {
    if (!project) return
    setOpening(true)
    try {
      requestId.current ||= crypto.randomUUID()
      const session = await chatApi.create(
        requestId.current,
        new AbortController().signal,
        project.workspaceId
      )
      navigate("/agent/chat/" + session.id)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "无法创建会话")
    } finally {
      setOpening(false)
    }
  }

  /** Persist the exact profile before enabling a build of that version. */
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setSaving(true)
    setError("")
    try {
      await subAppsApi.saveProject(app.id, app.version, {
        workspaceId: workspace,
        root: String(data.get("root")).trim(),
        output: String(data.get("output")).trim(),
        command: command.trim(),
        environment: command.trim()
          ? readSandboxEnvironment(data, image)
          : (project?.environment ?? {}),
      })
      await reload()
      toast.success("已保存源码和构建配置")
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试")
    } finally {
      setSaving(false)
    }
  }

  /** Stream the current build and expose only its confirmed candidate for publication. */
  async function build() {
    if (dirty || pending) return
    const controller = new AbortController()
    running.current = controller
    setBuilding(true)
    setRelease(undefined)
    setError("")
    setLogs("准备构建…\n")
    try {
      const result = await subAppsApi.build(
        app.id,
        app.version,
        releaseVersion,
        controller.signal,
        (text) => setLogs((prev) => prev + text)
      )
      setRelease(result)
      await reload()
      setVersion(undefined)
      setLogs(
        (prev) =>
          prev + `\n已登记 ${result.version} · ${result.fileCount} 个文件\n`
      )
    } catch (err) {
      setError(
        controller.signal.aborted
          ? "已取消构建，请到可部署版本核对是否已登记制品。"
          : err instanceof Error
            ? err.message
            : "构建失败"
      )
    } finally {
      running.current = null
      setBuilding(false)
    }
  }

  return (
    <div className="@container/dev">
      <div className="grid w-full min-w-0 items-start gap-4 text-sm @5xl/dev:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <h1 className="sr-only">开发与构建</h1>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={save}
          onChange={() => setDirty(true)}
        >
          <fieldset className="grid min-w-0 gap-4" disabled={pending}>
            <Card>
              <CardHeader>
                <CardTitle>源码位置</CardTitle>
                <CardDescription>
                  手动编辑文件或让 Agent 在同一工作区开发。
                </CardDescription>
                <CardAction>
                  <Button
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    render={
                      <Link
                        to={
                          "/apps/" +
                          app.id +
                          "/versions?tab=" +
                          VERSION_TAB.RELEASES
                        }
                      />
                    }
                  >
                    可部署版本
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="grid min-w-0 gap-4">
                <div className="grid min-w-0 items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                  <WorkspacePicker
                    value={workspace}
                    onChange={(next) => {
                      setWorkspace(next)
                      setDirty(true)
                    }}
                  />
                  <div className="grid gap-3">
                    <Label htmlFor="project-dir">项目目录</Label>
                    <Input
                      id="project-dir"
                      name="root"
                      required
                      value={root}
                      onChange={(e) => setRoot(e.target.value)}
                      placeholder="工作区根目录为 ."
                    />
                  </div>
                </div>
                {project &&
                  workspace === project.workspaceId &&
                  root === project.root && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEditing(true)}
                      >
                        <FileCodeIcon aria-hidden="true" />
                        编辑源码
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={opening}
                        onClick={() => void develop()}
                      >
                        <BotIcon aria-hidden="true" />
                        {opening ? "创建会话中…" : "用 Agent 开发"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setConfiguring(true)}
                      >
                        <Settings2Icon aria-hidden="true" />
                        开发沙箱配置
                      </Button>
                    </div>
                  )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>构建配置</CardTitle>
                <CardDescription>
                  命令留空时直接打包。产物目录需包含 index.html。
                </CardDescription>
              </CardHeader>
              <CardContent className="grid min-w-0 gap-4">
                <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                  <div className="grid gap-2">
                    <Label htmlFor="build-command">构建命令（选填）</Label>
                    <Textarea
                      id="build-command"
                      rows={2}
                      className="font-mono"
                      maxLength={8192}
                      placeholder="例如 npm ci && npm run build"
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="build-output">产物目录</Label>
                    <Input
                      id="build-output"
                      name="output"
                      required
                      defaultValue={project?.output ?? "public"}
                      placeholder="dist"
                    />
                  </div>
                </div>
                {usesSandbox && workspace && (
                  <>
                    {environment.error ? (
                      <RegionError
                        message={environment.error}
                        onRetry={() => void environment.reload()}
                      />
                    ) : !environment.data ? (
                      <Skeleton className="h-24" aria-label="加载构建环境" />
                    ) : (
                      <Accordion keepMounted>
                        <AccordionItem value="environment">
                          <AccordionTrigger type="button">
                            <span className="flex min-w-0 flex-wrap items-center gap-2">
                              构建沙箱
                              <span className="truncate text-xs font-normal text-muted-foreground">
                                {image || environment.data.images[0]}
                              </span>
                            </span>
                          </AccordionTrigger>
                          <AccordionContent className="grid min-w-0 gap-3">
                            <p className="text-xs text-muted-foreground">
                              使用源码副本，完成后回收。开发环境和生产密钥不会带入。
                            </p>
                            <SandboxEnvironmentFields
                              profiles={environment.data.profiles}
                              images={environment.data.images}
                              managed={environment.data.managed}
                              environment={project?.environment ?? {}}
                              image={image}
                              setImage={(value) => {
                                setImage(value)
                                setDirty(true)
                              }}
                            />
                          </AccordionContent>
                        </AccordionItem>
                      </Accordion>
                    )}
                  </>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {dirty && (
                    <span
                      role="status"
                      className="text-xs text-muted-foreground"
                    >
                      保存后可构建
                    </span>
                  )}
                  <Button
                    type="submit"
                    size="sm"
                    variant={dirty ? "default" : "outline"}
                    disabled={pending || !workspace || !dirty || unavailable}
                  >
                    {saving ? "保存中…" : "保存配置"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </fieldset>
        </form>
        <Card className="min-w-0 @5xl/dev:sticky @5xl/dev:top-0">
          <CardHeader>
            <CardTitle>构建控制台</CardTitle>
            <CardDescription>
              构建成功后可配置部署，不会自动上线。
            </CardDescription>
            <CardAction>
              {building ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => running.current?.abort()}
                >
                  <SquareIcon aria-hidden="true" />
                  取消构建
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    pending ||
                    dirty ||
                    unavailable ||
                    !releaseVersionPattern.test(releaseVersion)
                  }
                  variant={release || dirty ? "outline" : "default"}
                  onClick={() => void build()}
                >
                  <PlayIcon aria-hidden="true" />
                  {logs ? "重新构建" : "开始构建"}
                </Button>
              )}
            </CardAction>
          </CardHeader>
          <CardContent className="grid min-w-0 gap-3">
            <ReleaseVersionField
              label={release ? "下次构建版本号" : "版本号"}
              value={releaseVersion}
              onChange={setVersion}
              disabled={pending}
            />
            {release && (
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant="success-light">
                  构建成功 · {release.version}
                </Badge>
                <Button
                  size="sm"
                  nativeButton={false}
                  render={
                    <Link to={`/apps/${app.id}/configure/${release.id}`} />
                  }
                >
                  配置并发布
                </Button>
              </div>
            )}
            {!logs && (
              <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-lg bg-muted text-muted-foreground">
                <FileCodeIcon className="size-8" aria-hidden="true" />
                <span role="status" className="text-sm">
                  {building
                    ? "正在准备构建环境…"
                    : dirty
                      ? "保存配置后即可构建"
                      : "等待构建"}
                </span>
                {command.trim() && (
                  <code className="max-w-full truncate px-4 text-xs">
                    {command}
                  </code>
                )}
              </div>
            )}
            {logs && (
              <pre
                role="log"
                aria-label="构建日志"
                className="max-h-[55dvh] overflow-auto bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap"
              >
                {stripAnsi(logs)}
              </pre>
            )}
            {error && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <p className="text-destructive">{error}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void reload()}
                >
                  重新加载配置
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      {project && editing && (
        <SourceEditor project={project} onClose={() => setEditing(false)} />
      )}
      {project && configuring && (
        <WorkspaceEnvironmentDialog
          workspace={{ id: project.workspaceId, name: app.name }}
          onClose={() => setConfiguring(false)}
          onSaved={() => void environment.reload()}
        />
      )}
    </div>
  )
}
