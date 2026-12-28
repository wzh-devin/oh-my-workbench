import { useEffect, useState, type ReactNode } from "react"
import { Tabs as tabs_primitive } from "@base-ui/react/tabs"
import {
  Bot,
  Info,
  UserRound,
  Layers,
  Package,
  ChevronDown,
  Search,
  X,
  Plus,
  History,
  SlidersHorizontal,
  ScanSearch,
  FolderOpen,
} from "lucide-react"
import { Link } from "react-router"
import { toast } from "sonner"
import {
  PACKAGE_ACTION,
  PACKAGE_MANAGER,
  PACKAGE_SCOPE,
  PACKAGE_SOURCE,
  type PackageManager,
} from "@workbench/agent-tools/enums"
import { OptionSelect } from "@/components/shared/option-select"
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Badge } from "@/components/reui/badge"
import { EnvironmentCard } from "./environment-card"
import { Spinner } from "@/components/ui/spinner"
import { PackageList } from "./package-list"
import { PackageIcon, displayNames, managerInfo } from "./package-icon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Skeleton } from "@/components/ui/skeleton"
import { Empty, EmptyTitle } from "@/components/ui/empty"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"

import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogContent,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog"
import { RegionError } from "@/features/subapps/components/region-error"
import { useResource } from "@/features/subapps/model/use-resource"
import {
  sandboxApi,
  type SandboxWorkspace,
  type InstalledPackage,
  type PackageEvent,
  type PackageRequest,
  packageScopes,
} from "./sandbox-api"
import { InstallDialog } from "./package-dialog"

const sections = {
  TOOLS: "tools",
  ACTIVITY: "activity",
  SETTINGS: "settings",
} as const
// Hide the outgoing panel immediately so a fast second switch cannot stack two panels.
const panelReveal =
  "inert:hidden motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]"
const sourceLabels = {
  [PACKAGE_SOURCE.USER]: "我",
  [PACKAGE_SOURCE.AGENT]: "Agent",
  [PACKAGE_SOURCE.IMAGE]: "镜像",
  [PACKAGE_SOURCE.EXTERNAL]: "扫描发现",
}
const actions = {
  [PACKAGE_ACTION.VERSIONS]: "查询版本",
  [PACKAGE_ACTION.ACTIVATE]: "切换版本",
  [PACKAGE_ACTION.INSTALL]: "安装",
  [PACKAGE_ACTION.REMOVE]: "卸载",
  [PACKAGE_ACTION.REUSE]: "复用",
  [PACKAGE_ACTION.SCAN]: "扫描",
  [PACKAGE_ACTION.SNAPSHOT]: "读取",
  [PACKAGE_ACTION.POLICY]: "保存设置",
}
const sources = [
  { value: "", label: "全部来源" },
  ...Object.entries(sourceLabels).map(([value, label]) => ({ value, label })),
]

/** Display the observed origin separately from installation scope. */
function Origin({ source }: { source: InstalledPackage["source"] }) {
  const Icon =
    source === PACKAGE_SOURCE.AGENT
      ? Bot
      : source === PACKAGE_SOURCE.USER
        ? UserRound
        : source === PACKAGE_SOURCE.IMAGE
          ? Layers
          : ScanSearch
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Icon aria-hidden className="size-3.5" />
      {sourceLabels[source]}
    </span>
  )
}

const activityDay = new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" })
const activityTime = new Intl.DateTimeFormat("zh-CN", { timeStyle: "medium" })

/** Group the newest-first activity by local calendar day, keeping each session with its action. */
function PackageActivity({ events }: { events: PackageEvent[] }) {
  const days = new Map<string, PackageEvent[]>()
  for (const event of events) {
    const day = activityDay.format(new Date(event.at))
    const group = days.get(day)
    if (group) group.push(event)
    else days.set(day, [event])
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {Array.from(days, ([day, entries]) => (
        <section key={day} className="flex min-w-0 flex-col gap-4">
          <h2 className="text-sm font-semibold tracking-tight">{day}</h2>
          <ol className="flex flex-col gap-4">
            {entries.map((event, index) => (
              <li key={event.at + event.name} className="flex min-w-0 gap-3">
                <time
                  dateTime={event.at}
                  className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums"
                >
                  {activityTime.format(new Date(event.at))}
                </time>
                <div className="flex shrink-0 flex-col items-center gap-1">
                  <PackageIcon name={event.name} manager={event.manager} />
                  {index < entries.length - 1 && (
                    <span aria-hidden className="-mb-3 w-px flex-1 bg-border" />
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium">
                      {event.action === PACKAGE_ACTION.ACTIVATE
                        ? "切换至"
                        : actions[event.action]}{" "}
                      {event.manager === PACKAGE_MANAGER.MISE &&
                      Object.hasOwn(displayNames, event.name)
                        ? displayNames[event.name]
                        : event.name}
                    </span>
                    {event.version && (
                      <span className="font-mono text-xs text-muted-foreground">
                        {event.version}
                      </span>
                    )}
                    {event.error && (
                      <Badge variant="destructive-light">失败</Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Origin source={event.source} />
                    <span aria-hidden>·</span>
                    <span>
                      {packageScopes[event.scope]} {event.project}
                    </span>
                    {event.session && (
                      <Link
                        className="underline underline-offset-2 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                        to={"/agent/chat/" + encodeURIComponent(event.session)}
                        title={"会话 " + event.session}
                        aria-label={"查看会话 " + event.session}
                      >
                        查看会话
                      </Link>
                    )}
                  </div>
                  {event.error && (
                    <p className="text-xs text-destructive">{event.error}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}

/** Manage tools, activity and installation settings for the selected workspace and image. */
export function WorkspaceTools({
  workspace,
  images,
  children,
  refreshButton,
  revision,
  busy,
  setBusy,
}: {
  workspace: SandboxWorkspace
  images: string[]
  children: ReactNode
  refreshButton: ReactNode
  revision: number
  busy: boolean
  setBusy: (value: boolean) => void
}) {
  const [tab, setTab] = useState<string>(sections.TOOLS)
  const [project, setProject] = useState("")
  const [directory, setDirectory] = useState("")
  const [source, filter] = useState("")
  const [search, query] = useState("")
  const [editing, setEditing] = useState(false)
  const [initialGroup, setInitialGroup] = useState<PackageManager>()
  const [lastRequest, remember] = useState<PackageRequest>()
  const [detail, inspect] = useState<InstalledPackage>()
  const [remove, confirm] = useState(false)
  const [install, open] = useState(false)
  const [failure, fail] = useState("")
  const [pending, progress] = useState<PackageRequest>()
  const { data, error, loading, reload, replace } = useResource(
    (signal) =>
      sandboxApi.packages(
        workspace.id,
        { action: PACKAGE_ACTION.SNAPSHOT, project },
        signal
      ),
    [
      workspace.id,
      workspace.active,
      workspace.environment.image,
      revision,
      project,
    ]
  )
  const events = data?.events ?? []
  const keyword = search.trim().toLowerCase()
  const items =
    data?.items.filter(
      (row) =>
        (!source || source === row.source) &&
        [
          row.name,
          Object.hasOwn(displayNames, row.name) ? displayNames[row.name] : "",
          row.version,
          row.manager,
          managerInfo[row.manager].label,
          packageScopes[row.scope],
        ]
          .join(" ")
          .toLowerCase()
          .includes(keyword)
    ) ?? []
  const scanning = pending?.action === PACKAGE_ACTION.SCAN
  const scan = { action: PACKAGE_ACTION.SCAN, project }
  const disabled = busy || !data
  // Poll the worker's private snapshot only. Opening a page must never start a stopped sandbox.
  useEffect(() => {
    if (busy || loading || error || install || detail) return
    const timer = setInterval(() => {
      if (!document.hidden) void reload()
    }, 12000)
    return () => clearInterval(timer)
  }, [busy, loading, error, install, detail, reload])

  /** Preserve input on failure and publish only the inventory verified by the worker. */
  async function submit(request: PackageRequest) {
    if (busy || !data) return
    setBusy(true)
    remember(request)
    progress(request)
    fail("")
    const target = request.project ?? project
    try {
      const response = await sandboxApi.packages(workspace.id, {
        ...request,
        project: target,
      })
      if (response.error) {
        if (target === project) replace(response)
        throw new Error(response.error)
      }
      if (target !== project) {
        setProject(target)
        setDirectory(target)
      } else replace(response)
      setEditing(false)
      open(false)
      inspect(undefined)
      confirm(false)
      if (request.action !== PACKAGE_ACTION.POLICY) {
        setTab(sections.TOOLS)
        // Preserve search context when refreshing or managing an existing result.
        if (request.action === PACKAGE_ACTION.INSTALL || target !== project) {
          filter("")
          query("")
        }
        setInitialGroup(request.manager)
      }
      toast.success(
        response.outcome === PACKAGE_ACTION.REUSE
          ? "已有匹配版本，已复用"
          : actions[request.action] + "完成"
      )
    } catch (err) {
      fail(err instanceof Error ? err.message : "操作失败，请重试")
    } finally {
      progress(undefined)
      setBusy(false)
    }
  }

  /** Clear dialog errors only after the active request finishes. */
  function close() {
    if (busy) return
    open(false)
    inspect(undefined)
    confirm(false)
    fail("")
  }
  const session =
    detail?.source === PACKAGE_SOURCE.AGENT
      ? events.find(
          (e) =>
            e.action === PACKAGE_ACTION.INSTALL &&
            !e.error &&
            e.manager === detail.manager &&
            e.scope === detail.scope &&
            e.name === detail.name &&
            e.version === detail.version &&
            (detail.scope !== PACKAGE_SCOPE.PROJECT ||
              (e.project ?? "") === project)
        )?.session
      : undefined

  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(String(value))}
        className="min-w-0 gap-6"
      >
        <div className="flex flex-col gap-3 @2xl:flex-row @2xl:justify-between @2xl:border-b">
          <div className="relative flex border-b pb-2 @2xl:border-b-0">
            <TabsList
              aria-label="环境管理"
              variant="line"
              className="*:after:hidden @max-xs:[&_svg]:hidden"
            >
              <TabsTrigger value={sections.TOOLS}>
                <Package aria-hidden />
                工具与依赖
              </TabsTrigger>
              <TabsTrigger value={sections.ACTIVITY}>
                <History aria-hidden />
                活动记录
              </TabsTrigger>
              <TabsTrigger value={sections.SETTINGS}>
                <SlidersHorizontal aria-hidden />
                沙箱设置
              </TabsTrigger>
              {/* Scale a 1px line so position and length animate together without reflow. */}
              <tabs_primitive.Indicator
                className="pointer-events-none absolute -bottom-px left-0 h-0.5 w-px origin-left bg-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                style={({ activeTabSize }) =>
                  activeTabSize
                    ? {
                        transform: `translateX(var(--active-tab-left)) scaleX(${activeTabSize.width})`,
                      }
                    : {}
                }
              />
            </TabsList>
          </div>
          <div className="flex items-center gap-2 @2xl:pb-2">
            {refreshButton}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void submit(scan)}
            >
              {scanning ? (
                <Spinner aria-hidden className="motion-reduce:animate-none" />
              ) : (
                <ScanSearch aria-hidden />
              )}
              {scanning ? "扫描中…" : "扫描环境"}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => {
                fail("")
                open(true)
              }}
            >
              <Plus aria-hidden />
              安装工具或包
            </Button>
          </div>
        </div>
        {error && <RegionError message={error} onRetry={() => void reload()} />}
        {!data && loading && (
          <div
            role="status"
            aria-label="正在读取工具"
            className="grid grid-cols-2 gap-3 @4xl:grid-cols-4"
          >
            {[1, 2, 3, 4].map((n) => (
              <Skeleton key={n} className="h-28" />
            ))}
          </div>
        )}
        {failure && lastRequest && !install && !detail && !editing && (
          <RegionError
            message={failure}
            onRetry={() => void submit(lastRequest)}
          />
        )}
        <TabsContent
          value={sections.TOOLS}
          className={`flex min-w-0 flex-col gap-6 ${panelReveal}`}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <InputGroup className="flex-1 basis-44 @2xl:max-w-xs">
              <InputGroupAddon>
                <Search aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="搜索工具或版本"
                placeholder="搜索名称、软件源或版本"
                value={search}
                onChange={(e) => query(e.target.value)}
              />
              {search && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label="清空搜索"
                    onClick={() => query("")}
                  >
                    <X aria-hidden />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
            <OptionSelect
              label="安装来源"
              value={source}
              options={sources}
              onValueChange={filter}
            />
            <div className="flex min-w-0 flex-wrap items-center gap-2 @2xl:ml-auto">
              {data?.scanned && (
                <span
                  className="text-xs text-muted-foreground tabular-nums"
                  title={new Date(data.scanned).toLocaleString("zh-CN")}
                >
                  上次扫描{" "}
                  {new Date(data.scanned).toLocaleString("zh-CN", {
                    month: "numeric",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              )}
              <Popover
                open={editing}
                onOpenChange={(value) => {
                  if (busy) return
                  setDirectory(project)
                  setEditing(value)
                  fail("")
                }}
              >
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      className="max-w-56"
                      aria-label="切换项目目录"
                    />
                  }
                >
                  <FolderOpen aria-hidden />
                  <span className="truncate">
                    /workspace{project && "/" + project}
                  </span>
                  <ChevronDown aria-hidden />
                </PopoverTrigger>
                <PopoverContent align="end">
                  <PopoverTitle>项目目录</PopoverTitle>
                  <form
                    className="grid min-w-0 gap-3"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void submit({ ...scan, project: directory.trim() })
                    }}
                  >
                    <Input
                      value={directory}
                      aria-label="项目相对目录"
                      placeholder="留空使用工作区根目录"
                      disabled={busy}
                      onChange={(e) => setDirectory(e.target.value)}
                    />
                    {failure && (
                      <p role="alert" className="text-xs text-destructive">
                        {failure}
                      </p>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setDirectory("")}
                      >
                        根目录
                      </Button>
                      <Button type="submit" size="sm" disabled={disabled}>
                        {scanning ? "扫描中…" : "切换并扫描"}
                      </Button>
                    </div>
                  </form>
                </PopoverContent>
              </Popover>
            </div>
          </div>
          {data &&
            (items.length > 0 ? (
              <PackageList
                items={items}
                filtered={Boolean(source || search.trim())}
                initialGroup={initialGroup}
                busy={busy}
                inspect={(row) => {
                  fail("")
                  inspect(row)
                }}
              />
            ) : (
              <Empty>
                <EmptyTitle>
                  {source || search
                    ? "没有匹配的工具或依赖"
                    : data.scanned
                      ? "当前目录未发现可用工具"
                      : "扫描工作区环境"}
                </EmptyTitle>
                {source || search ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      query("")
                      filter("")
                    }}
                  >
                    清除筛选
                  </Button>
                ) : (
                  <>
                    <p className="text-sm text-muted-foreground">
                      {workspace.active
                        ? "读取当前沙箱里的工具和依赖。"
                        : "扫描和安装会临时启动沙箱，完成后自动回收。"}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => void submit(scan)}
                    >
                      {scanning ? "扫描中…" : "立即扫描"}
                    </Button>
                  </>
                )}
              </Empty>
            ))}
        </TabsContent>
        <TabsContent value={sections.SETTINGS} className={panelReveal}>
          <EnvironmentCard
            workspace
            name={workspace.name}
            images={images}
            environment={workspace.environment}
            badge={
              <Badge
                variant={workspace.active ? "success-light" : "primary-light"}
              >
                {workspace.active ? "运行中" : "未启动"}
              </Badge>
            }
          >
            {data && (
              <div className="flex w-full items-center gap-2 @3xl:w-auto @3xl:border-r @3xl:pr-3">
                <Switch
                  id="ask-install"
                  size="sm"
                  checked={data.confirm}
                  disabled={disabled}
                  onCheckedChange={(confirm) =>
                    void submit({ action: PACKAGE_ACTION.POLICY, confirm })
                  }
                />
                <div className="flex items-center gap-1">
                  <label
                    htmlFor="ask-install"
                    className="cursor-pointer text-xs font-medium"
                  >
                    Agent 安装前始终确认
                  </label>
                  <Popover>
                    <PopoverTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          className="text-muted-foreground"
                          aria-label="查看安装确认说明"
                        />
                      }
                    >
                      <Info aria-hidden />
                    </PopoverTrigger>
                    <PopoverContent side="top">
                      <PopoverTitle>安装确认</PopoverTitle>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        开启后，Agent
                        在当前工作区和镜像中通过平台安装新工具或依赖时，每次都会询问。关闭后沿用对话审批设置。Shell
                        命令仍按命令审批设置执行。
                      </p>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
            )}
            {children}
          </EnvironmentCard>
        </TabsContent>
        <TabsContent value={sections.ACTIVITY} className={panelReveal}>
          {data && !events.length && (
            <Empty>
              <EmptyTitle>暂无安装或复用记录</EmptyTitle>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setTab(sections.TOOLS)}
              >
                查看工具
              </Button>
            </Empty>
          )}
          {events.length > 0 && <PackageActivity events={events} />}
        </TabsContent>
      </Tabs>
      {install && (
        <InstallDialog
          workspace={workspace}
          project={project}
          preset={detail}
          busy={busy}
          failure={failure}
          close={close}
          submit={(coordinate) =>
            void submit({ action: PACKAGE_ACTION.INSTALL, ...coordinate })
          }
        />
      )}
      {detail && !install && !remove && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) close()
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-3 break-all">
                <PackageIcon
                  name={detail.name}
                  large
                  manager={detail.manager}
                />
                {detail.name} {detail.version}
              </DialogTitle>
              <DialogDescription>
                {detail.manager} · {packageScopes[detail.scope]}{" "}
                {detail.source !== PACKAGE_SOURCE.IMAGE &&
                  " · " + sourceLabels[detail.source]}
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm break-all">
              {detail.scope === PACKAGE_SCOPE.IMAGE
                ? "随镜像提供，无法单独卸载。"
                : detail.scope === PACKAGE_SCOPE.PROJECT
                  ? "项目 /workspace/" + project
                  : detail.scope === PACKAGE_SCOPE.SHARED
                    ? "相同镜像下的工作区只读共享。"
                    : detail.manager === PACKAGE_MANAGER.APT
                      ? "安装在工作区，后续命令可用。卸载也会移除随此版本下载的依赖。"
                      : "相同工作区和镜像下的会话可复用。"}
            </p>
            {session && (
              <Link
                className="text-sm underline underline-offset-2"
                to={"/agent/chat/" + encodeURIComponent(session)}
              >
                查看安装会话 {session}
              </Link>
            )}
            <DialogFooter>
              {(detail.scope === PACKAGE_SCOPE.PROJECT ||
                detail.scope === PACKAGE_SCOPE.SHARED ||
                (detail.scope === PACKAGE_SCOPE.WORKSPACE &&
                  (detail.manager === PACKAGE_MANAGER.MISE ||
                    detail.manager === PACKAGE_MANAGER.APT))) && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => confirm(true)}
                >
                  卸载版本
                </Button>
              )}
              {failure && (
                <p role="alert" className="text-sm text-destructive">
                  {failure}
                </p>
              )}
              {(detail.manager === PACKAGE_MANAGER.MISE ||
                detail.manager === PACKAGE_MANAGER.APT) &&
                (detail.scope === PACKAGE_SCOPE.WORKSPACE ||
                  detail.scope === PACKAGE_SCOPE.SHARED) &&
                !detail.active && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void submit({
                        action: PACKAGE_ACTION.ACTIVATE,
                        manager: detail.manager,
                        name: detail.name,
                        scope: detail.scope,
                        version: detail.version,
                      })
                    }
                  >
                    {detail.scope === PACKAGE_SCOPE.SHARED
                      ? "设为共享默认"
                      : "设为工作区默认"}
                  </Button>
                )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => open(true)}
              >
                安装其他版本
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {remove && detail && (
        <AlertDialog
          open
          onOpenChange={(v) => {
            if (!v) close()
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="break-all">
                卸载 {detail.name} {detail.version}？
              </AlertDialogTitle>
              <AlertDialogDescription>
                {detail.scope === PACKAGE_SCOPE.SHARED
                  ? "这会影响使用该版本的所有工作区。"
                  : detail.manager === PACKAGE_MANAGER.NPM
                    ? "会修改项目的 npm 依赖清单和锁文件。"
                    : "依赖此版本的任务可能无法继续运行。"}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {failure && (
              <p role="alert" className="text-sm text-destructive">
                {failure}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
              <AlertDialogAction
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  void submit({
                    action: PACKAGE_ACTION.REMOVE,
                    manager: detail.manager,
                    scope: detail.scope,
                    name: detail.name,
                    version: detail.version,
                  })
                }
              >
                {busy ? "卸载中…" : "确认卸载"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  )
}
