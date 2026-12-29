import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import {
  FolderOpenIcon,
  ChevronRightIcon,
  LinkIcon,
  AlertCircleIcon,
  GitBranchIcon,
  FolderCodeIcon,
  Settings2Icon,
} from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { IconTile } from "@/components/reui/icon-tile"
import { Badge } from "@/components/reui/badge"
import {
  SegmentedSwitch,
  SegmentedSwitchItem,
} from "@/components/shared/segmented-switch"
import { Button } from "@/components/ui/button"
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Item } from "@/components/ui/item"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useAgentWorkspace } from "@/features/agent/workspace/hooks/agent-provider"
import { RegionError } from "./region-error"
import { Spinner } from "@/components/ui/spinner"
import { Docker } from "@/components/ui/svgs/docker"
import { GithubDark } from "@/components/ui/svgs/githubDark"
import { GithubLight } from "@/components/ui/svgs/githubLight"
import { subAppsApi } from "../api/subapps-api"
import {
  CONTAINER_SOURCE,
  type ContainerSource,
  type ContainerKind,
} from "../model/types"
import { useAppContext } from "./app-detail-layout"

export const sourceLabels = {
  [CONTAINER_SOURCE.WORKSPACE]: "工作区构建",
  [CONTAINER_SOURCE.GIT]: "Git 仓库",
  [CONTAINER_SOURCE.IMAGE]: "Docker 镜像",
  [CONTAINER_SOURCE.LOCAL]: "本地源码",
}
const pickerUrl =
  import.meta.env.DEV &&
  ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname) &&
  import.meta.env.DEV_PROJECT_PICKER

/** 来源切换和概览共用品牌图标，GitHub 标识随主题切换。 */
export function SourceIcon({
  kind,
  className,
}: {
  kind: ContainerKind
  className?: string
}) {
  switch (kind) {
    case CONTAINER_SOURCE.GIT:
      return (
        <>
          <GithubLight
            aria-hidden="true"
            className={cn(className, "dark:hidden")}
          />
          <GithubDark
            aria-hidden="true"
            className={cn(className, "hidden dark:block")}
          />
        </>
      )
    case CONTAINER_SOURCE.IMAGE:
      return <Docker aria-hidden="true" className={className} />
    case CONTAINER_SOURCE.WORKSPACE:
    case CONTAINER_SOURCE.LOCAL:
      return <FolderCodeIcon aria-hidden="true" className={className} />
  }
}

/** 三组字段占用同一网格位置以稳定弹窗尺寸，仅当前组参与校验和提交。 */
function SourceFields({
  kind,
  current,
  children,
}: {
  kind: ContainerKind
  current: ContainerKind
  children: ReactNode
}) {
  return (
    <fieldset
      aria-label={sourceLabels[kind]}
      disabled={kind !== current}
      aria-hidden={kind !== current}
      className="col-start-1 row-start-1 grid min-w-0 gap-4 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] aria-hidden:invisible aria-hidden:opacity-0 motion-reduce:transition-none"
    >
      {children}
    </fieldset>
  )
}

/** 在同一弹窗内保留各来源草稿，保存时仅提交当前来源。 */
export function BuildSourceForm({
  onSaved,
  saving,
  setSaving,
}: {
  onSaved: () => void
  saving: boolean
  setSaving: (value: boolean) => void
}) {
  const { app, reload } = useAppContext()
  const saved = app.buildSource
  const workspace =
    saved?.kind === CONTAINER_SOURCE.WORKSPACE ? saved : undefined
  const { workspaces, workspacesLoading, workspacesError, retryWorkspaces } =
    useAgentWorkspace()
  const [workspaceId, setWorkspaceId] = useState(workspace?.workspaceId ?? "")
  const selectedWorkspace = workspaces.find((item) => item.id === workspaceId)
  const [kind, setKind] = useState<ContainerKind>(
    saved?.kind ?? (pickerUrl ? CONTAINER_SOURCE.LOCAL : CONTAINER_SOURCE.GIT)
  )
  const [picking, setPicking] = useState(false)
  const picker = useRef<AbortController | null>(null)
  useEffect(() => () => picker.current?.abort(), [])
  const busy = saving || picking
  const [error, setError] = useState("")
  const git = saved?.kind === CONTAINER_SOURCE.GIT ? saved : undefined
  const image = saved?.kind === CONTAINER_SOURCE.IMAGE ? saved : undefined
  const local = kind === CONTAINER_SOURCE.LOCAL
  const [localPath, setLocalPath] = useState(
    saved?.kind === CONTAINER_SOURCE.LOCAL && saved.root.startsWith("/")
      ? saved.root
      : ""
  )
  const localRoot = localPath.trim().replace(/\/+$/, "")
  const invalidPath =
    localPath !== "" &&
    (!localRoot.startsWith("/") ||
      localRoot.includes("\\") ||
      localRoot
        .split("/")
        .slice(1)
        .some((part) => !part || part === "." || part === ".."))
  const directory =
    localRoot && !invalidPath ? localRoot.split("/").at(-1) : undefined
  const api = app.liveManifest?.components.api

  /** 系统选择器取消时保留原路径，选定后仍由构建节点校验应用声明。 */
  async function chooseProject() {
    const controller = new AbortController()
    picker.current = controller
    setPicking(true)
    setError("")
    try {
      const response = await fetch(pickerUrl, {
        method: "POST",
        signal: controller.signal,
      })
      if (response.status === 204) return
      if (!response.ok) throw new Error("无法打开目录选择器")
      const path = await response.text()
      if (!path.startsWith("/") || /[\r\n]/.test(path))
        throw new Error("目录路径无效")
      setLocalPath(path === "/" ? path : path.replace(/\/$/, ""))
    } catch {
      if (!controller.signal.aborted)
        setError("无法选择项目目录，请重试或手动输入绝对路径。")
    } finally {
      setPicking(false)
    }
  }

  /** 保存配置后重新读取应用版本，防止旧页面触发不同来源的构建。 */
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || (local && (!localRoot || invalidPath))) return
    const fields = new FormData(event.currentTarget)
    const source: ContainerSource =
      kind === CONTAINER_SOURCE.WORKSPACE
        ? { kind, workspaceId, root: String(fields.get("projectRoot")).trim() }
        : kind === CONTAINER_SOURCE.GIT
          ? {
              kind,
              root: String(fields.get("root")).trim() || ".",
              repository: String(fields.get("repository")).trim(),
              branch: String(fields.get("branch")).trim(),
            }
          : kind === CONTAINER_SOURCE.IMAGE
            ? {
                kind,
                image: String(fields.get("image")).trim(),
                port: Number(fields.get("port")),
                health: String(fields.get("health")).trim(),
              }
            : { kind, root: localRoot }
    setSaving(true)
    setError("")
    try {
      await subAppsApi.saveSource(app.id, app.version, source)
      await reload()
      onSaved()
      toast.success("已保存部署来源")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "来源保存失败")
    } finally {
      setSaving(false)
    }
  }
  return (
    <form
      onSubmit={save}
      onChange={() => setError("")}
      className="flex min-h-0 min-w-0 flex-col gap-4"
    >
      <DialogHeader className="me-6 flex-row items-center gap-3">
        <IconTile variant="frame">
          <Settings2Icon aria-hidden="true" />
        </IconTile>
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="flex items-center gap-2 tracking-tight whitespace-nowrap">
            部署来源
            <Badge
              variant="outline"
              className="min-w-0 shrink"
              title={app.slug}
            >
              <span className="truncate">{app.slug}</span>
            </Badge>
          </DialogTitle>
          <DialogDescription className="text-xs">
            保存后需手动部署。
          </DialogDescription>
        </div>
      </DialogHeader>
      {workspace ? (
        <fieldset className="grid gap-4" disabled={busy}>
          <div className="grid gap-2">
            <Label htmlFor="build-workspace">工作区</Label>
            {workspacesError ? (
              <RegionError
                message={workspacesError}
                onRetry={retryWorkspaces}
              />
            ) : (
              <Select
                value={selectedWorkspace?.id ?? null}
                onValueChange={(value) => setWorkspaceId(value ?? "")}
                disabled={workspacesLoading || !workspaces.length}
              >
                <SelectTrigger id="build-workspace" className="w-full">
                  <SelectValue
                    placeholder={
                      workspacesLoading
                        ? "正在加载工作区"
                        : workspaces.length
                          ? "选择工作区"
                          : "暂无可用工作区"
                    }
                  >
                    {selectedWorkspace?.name}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {workspaces.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="project-root">项目目录</Label>
            <Input
              id="project-root"
              name="projectRoot"
              defaultValue={workspace.root}
              placeholder={`apps/${app.slug}`}
              required
              maxLength={256}
              aria-describedby="project-root-hint"
            />
            <p id="project-root-hint" className="text-xs text-muted-foreground">
              填写工作区内的相对路径。更换目录时，omw.json 中的应用标识需为{" "}
              {app.slug}。
            </p>
          </div>
        </fieldset>
      ) : (
        <SegmentedSwitch<ContainerKind>
          size="default"
          className="grid w-full grid-cols-3"
          value={kind}
          onValueChange={(value) => {
            if (value) {
              setKind(value)
              setError("")
            }
          }}
          aria-label="来源类型"
        >
          {[
            CONTAINER_SOURCE.GIT,
            CONTAINER_SOURCE.LOCAL,
            CONTAINER_SOURCE.IMAGE,
          ].map((value) => (
            <SegmentedSwitchItem
              key={value}
              value={value}
              disabled={busy}
              className="min-w-0 max-sm:text-xs"
            >
              <span className="inline-flex items-center gap-1.5 max-[420px]:flex-col max-[420px]:gap-1">
                <SourceIcon kind={value} />
                {sourceLabels[value]}
              </span>
            </SegmentedSwitchItem>
          ))}
        </SegmentedSwitch>
      )}
      <div
        hidden={!!workspace}
        className="-m-1 flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-1"
      >
        <fieldset
          disabled={busy}
          className="grid min-w-0 grid-cols-1 items-start"
        >
          <SourceFields kind={CONTAINER_SOURCE.GIT} current={kind}>
            <div className="grid gap-2">
              <Label htmlFor="repository">HTTPS 仓库地址</Label>
              <InputGroup>
                <InputGroupAddon>
                  <LinkIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id="repository"
                  name="repository"
                  type="url"
                  placeholder="https://github.com/owner/repo.git"
                  required
                  defaultValue={git?.repository}
                  aria-describedby="repo-hint"
                />
              </InputGroup>
              <p id="repo-hint" className="text-xs text-muted-foreground">
                私有仓库请在构建节点配置只读凭据，地址中请勿填写令牌。
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="branch">部署分支</Label>
                <InputGroup>
                  <InputGroupAddon>
                    <GitBranchIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="branch"
                    name="branch"
                    placeholder="main"
                    required
                    defaultValue={git?.branch ?? "main"}
                  />
                </InputGroup>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="git-root">应用根目录</Label>
                <InputGroup>
                  <InputGroupAddon>
                    <FolderCodeIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="git-root"
                    name="root"
                    placeholder="."
                    defaultValue={git?.root ?? "."}
                    aria-describedby="root-hint"
                  />
                </InputGroup>
              </div>
              <p
                id="root-hint"
                className="col-span-2 text-xs text-muted-foreground"
              >
                填写包含 omw.json 的相对目录，仓库根目录填 <code>.</code>
              </p>
            </div>
          </SourceFields>
          <SourceFields kind={CONTAINER_SOURCE.IMAGE} current={kind}>
            <div className="grid gap-2">
              <Label htmlFor="image">镜像地址</Label>
              <InputGroup>
                <InputGroupAddon>
                  <Docker aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id="image"
                  name="image"
                  required
                  placeholder="ghcr.io/owner/app:1.0"
                  defaultValue={image?.image}
                  aria-describedby="image-hint"
                />
              </InputGroup>
              <p id="image-hint" className="text-xs text-muted-foreground">
                使用构建节点允许的镜像仓库，地址需包含标签或摘要。
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="port">服务端口</Label>
                <Input
                  id="port"
                  name="port"
                  type="number"
                  min={1}
                  max={65535}
                  required
                  placeholder="8080"
                  defaultValue={image?.port ?? api?.port ?? 8080}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="health">健康检查路径</Label>
                <Input
                  id="health"
                  name="health"
                  placeholder="/ready"
                  required
                  defaultValue={
                    image?.health ?? api?.healthCheckPath ?? "/ready"
                  }
                />
              </div>
              <p className="col-span-2 text-xs text-muted-foreground">
                升级时沿用当前镜像的应用声明。
              </p>
            </div>
          </SourceFields>
          <SourceFields kind={CONTAINER_SOURCE.LOCAL} current={kind}>
            {pickerUrl ? (
              <Item
                variant="outline"
                className="min-w-0 cursor-pointer flex-nowrap border-dashed text-left hover:border-foreground/40"
                render={
                  <button
                    type="button"
                    onClick={chooseProject}
                    aria-busy={picking}
                  />
                }
              >
                <IconTile
                  variant="soft"
                  className="text-sky-600 dark:text-sky-400"
                >
                  {picking ? (
                    <Spinner aria-hidden="true" />
                  ) : (
                    <FolderOpenIcon aria-hidden="true" />
                  )}
                </IconTile>
                <span
                  className="flex min-w-0 flex-1 flex-col gap-0.5"
                  aria-live="polite"
                >
                  <span className="truncate font-medium" title={directory}>
                    {picking ? "正在选择目录…" : (directory ?? "选择项目目录")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {picking
                      ? "请在系统窗口中选择文件夹"
                      : directory
                        ? "点击更换项目目录"
                        : "选择包含 omw.json 的文件夹"}
                  </span>
                </span>
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </Item>
            ) : (
              <Item variant="muted" className="flex-nowrap">
                <FolderCodeIcon
                  aria-hidden="true"
                  className="size-4 shrink-0"
                />
                <span className="text-sm">
                  请指定构建节点上包含 omw.json 的项目目录。
                </span>
              </Item>
            )}
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="local-root">本地源码目录</Label>
              <Input
                id="local-root"
                placeholder={
                  pickerUrl
                    ? "选择目录或手动输入绝对路径"
                    : "输入构建节点上的绝对路径"
                }
                required
                value={localPath}
                aria-invalid={invalidPath}
                aria-describedby="local-hint"
                onChange={(event) => setLocalPath(event.target.value)}
              />
              <p
                id="local-hint"
                aria-live="polite"
                className="text-xs text-muted-foreground"
              >
                {invalidPath ? (
                  <span className="text-destructive">
                    请输入完整的绝对路径，不能使用 . 或 .. 代替目录。
                  </span>
                ) : (
                  "保存时校验 omw.json，构建将包含未提交的修改。"
                )}
              </p>
            </div>
          </SourceFields>
        </fieldset>
      </div>
      {error && (
        <div className="animate-in duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none">
          <Alert variant="destructive">
            <AlertCircleIcon aria-hidden="true" />
            <AlertDescription className="wrap-anywhere">
              {error}
            </AlertDescription>
          </Alert>
        </div>
      )}
      <DialogFooter className="flex-row justify-end">
        <DialogClose
          render={<Button type="button" variant="outline" disabled={saving} />}
        >
          取消
        </DialogClose>
        <Button
          type="submit"
          disabled={
            busy ||
            (workspace && !selectedWorkspace) ||
            (local && (!localRoot || invalidPath))
          }
        >
          {saving && <Spinner data-icon="inline-start" aria-hidden="true" />}
          <span aria-live="polite">{saving ? "保存中…" : "保存来源"}</span>
        </Button>
      </DialogFooter>
    </form>
  )
}
