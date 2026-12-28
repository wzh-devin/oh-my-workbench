import { useEffect, useRef, useState } from "react"
import { Link, Navigate, useParams, useSearchParams } from "react-router"
import {
  ChevronsUpDownIcon,
  PlusIcon,
  RefreshCwIcon,
  CopyIcon,
  PencilIcon,
  PauseIcon,
  PlayIcon,
  SquareIcon,
  ScrollTextIcon,
  Settings2Icon,
  BoxesIcon,
} from "lucide-react"
import { toast } from "sonner"
import { HeaderActions } from "@/components/app-shell/header-actions"
import { Badge } from "@/components/reui/badge"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Empty, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkspaceEnvironmentDialog } from "@/features/agent/workspace/components/workspace-environment-dialog"
import { RegionError } from "@/features/subapps/components/region-error"
import { useResource } from "@/features/subapps/model/use-resource"
import { WorkspaceTools } from "./workspace-tools"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { EnvironmentCard, ProfileStarters } from "./environment-card"
import { ImageList } from "./image-list"
import { SandboxList } from "./sandbox-list"
import {
  ImageActions,
  ProfileDialog,
  type ProfileDraft,
} from "./profile-dialog"
import { RunningInstances, ServicesDialog } from "./running-instances"
import { sandboxApi, SANDBOX_VIEW, type SandboxWorkspace } from "./sandbox-api"

const views = {
  [SANDBOX_VIEW.PROFILES]: "环境模板",
  [SANDBOX_VIEW.IMAGES]: "工具镜像",
  [SANDBOX_VIEW.WORKSPACES]: "工作区环境",
  [SANDBOX_VIEW.RUNNING]: "运行实例",
}
type View = keyof typeof views
type Action = {
  title: string
  description: string
  label: string
  run: () => Promise<unknown>
}

/** Keep route changes from carrying an edit or a confirmation into a different view. */
export function SandboxPage() {
  const { view = SANDBOX_VIEW.WORKSPACES } = useParams()
  if (!Object.hasOwn(views, view)) return <Navigate replace to="/sandboxes" />
  return <SandboxView key={view} view={view as View} />
}

/** Resolve image reference links against the loaded catalog and manage sandbox actions. */
function SandboxView({ view }: { view: View }) {
  const running = view === SANDBOX_VIEW.RUNNING
  // Refresh the lease IDs with the inventory so actions always refer to the displayed generation.
  const { data, error, reload, loading } = useResource(
    async (signal) => {
      const catalog = await sandboxApi.catalog(signal)
      const instances =
        running && catalog.enabled ? await sandboxApi.running(signal) : []
      return { ...catalog, instances }
    },
    [view]
  )
  const [draft, setDraft] = useState<ProfileDraft>()
  const [settings, setSettings] = useState<SandboxWorkspace>()
  const [services, setServices] = useState<SandboxWorkspace>()
  const [confirm, setConfirm] = useState<Action>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState("")
  const [paused, setPaused] = useState(false)
  const [starting, setStarting] = useState<string>()
  const [params, setParams] = useSearchParams()
  const workspaceId = params.get("workspace")
  const ws = workspaceId
    ? data?.workspaces.find((item) => item.id === workspaceId)
    : data?.workspaces[0]
  const [revision, refresh] = useState(0)
  const title = views[view]
  const profiles = view === SANDBOX_VIEW.PROFILES
  const images = view === SANDBOX_VIEW.IMAGES
  const workspaces = view === SANDBOX_VIEW.WORKSPACES
  const profileId = profiles && data ? params.get("profile") : null
  const profileCard = useRef<HTMLDivElement>(null)

  // Wait for the catalog, then focus once so refreshing or filtering won't steal focus.
  useEffect(() => {
    if (!profileId) return
    const card = profileCard.current
    if (!card) {
      toast.error("找不到该环境模板")
      return
    }
    card.focus({ preventScroll: true })
    card.scrollIntoView({ block: "center" })
  }, [profileId])

  useEffect(() => {
    if (
      (!running && !workspaces) ||
      paused ||
      !data?.enabled ||
      loading ||
      busy ||
      error ||
      settings ||
      confirm
    )
      return
    const timer = setInterval(() => {
      if (!document.hidden) void reload()
    }, 10000)
    return () => clearInterval(timer)
  }, [
    running,
    workspaces,
    paused,
    data,
    loading,
    busy,
    error,
    settings,
    confirm,
    reload,
  ])

  /** Refresh the catalog only after the server acknowledges the requested change. */
  async function execute(run: Action["run"], success: string) {
    if (busy) return
    setBusy(true)
    setFailure("")
    try {
      await run()
      setConfirm(undefined)
      toast.success(success)
      await reload()
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "操作失败，请重试")
    } finally {
      setBusy(false)
      setStarting(undefined)
    }
  }

  /** Clear previous inline errors before the user confirms a different operation. */
  function requestConfirmation(action: Action) {
    setFailure("")
    setConfirm(action)
  }

  /** Capture the instance the operator saw so a replacement cannot be stopped by mistake. */
  function stop(ws: SandboxWorkspace) {
    const active = ws.active
    if (!active) return
    requestConfirmation({
      title: "停止「" + ws.name + "」的沙箱？",
      description: "所有运行中的任务和服务都会中断。工作区文件和配置会保留。",
      label: "停止沙箱",
      run: () => sandboxApi.stop(ws.id, active),
    })
  }

  const refreshButton = (
    <Button
      type="button"
      variant="outline"
      size="icon-sm"
      aria-label="刷新"
      disabled={loading || busy}
      onClick={() => {
        setFailure("")
        refresh((n) => n + 1)
        void reload()
      }}
    >
      {loading ? (
        <Spinner aria-label="刷新中" className="motion-reduce:animate-none" />
      ) : (
        <RefreshCwIcon aria-hidden />
      )}
    </Button>
  )

  return (
    <section className="-m-4 flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-4 text-sm sm:p-6">
      <div
        className={
          "@container mx-auto flex w-full min-w-0 flex-col gap-6 " +
          (workspaces ? "max-w-6xl" : "max-w-7xl")
        }
      >
        <h1 className="sr-only">{title}</h1>
        <HeaderActions>
          {workspaces ? (
            ws &&
            data?.enabled && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  disabled={busy}
                  aria-label={"选择工作区，当前为" + ws.name}
                  type="button"
                  aria-current="page"
                  className="inline-flex max-w-48 min-w-0 cursor-pointer items-center gap-1 text-sm font-normal text-foreground transition-colors hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none"
                >
                  <span className="truncate" title={ws.name}>
                    {ws.name}
                  </span>
                  <ChevronsUpDownIcon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-max max-w-[min(20rem,var(--available-width))]">
                  <DropdownMenuRadioGroup
                    aria-label="工作区"
                    value={ws.id}
                    onValueChange={(workspace) => setParams({ workspace })}
                  >
                    {data.workspaces.map((item) => (
                      <DropdownMenuRadioItem
                        key={item.id}
                        value={item.id}
                        closeOnClick
                      >
                        <span className="wrap-anywhere">{item.name}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          ) : (
            <>
              {running && data?.enabled && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPaused(!paused)}
                  aria-label={paused ? "恢复自动刷新" : "暂停自动刷新"}
                >
                  {paused ? (
                    <PlayIcon aria-hidden />
                  ) : (
                    <PauseIcon aria-hidden />
                  )}
                  <span className="hidden sm:inline">
                    {paused ? "已暂停" : "每 10 秒"}
                  </span>
                </Button>
              )}
              {refreshButton}
              {data?.enabled && profiles && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setDraft({ name: "", environment: {} })}
                >
                  <PlusIcon aria-hidden="true" />
                  <span className="max-[360px]:sr-only">新建模板</span>
                </Button>
              )}
              {data?.enabled && images && <ImageActions onSaved={reload} />}
            </>
          )}
        </HeaderActions>
        {error && <RegionError message={error} onRetry={() => void reload()} />}
        {!data && loading && (
          <Skeleton
            role="status"
            aria-label="正在读取沙箱配置"
            className="h-32"
          />
        )}
        {data && (
          <>
            {!data.enabled && (
              <RegionError
                message="节点未启用沙箱，请检查 SANDBOX_ENABLED、OMW_HOME_HOST 和部署执行器。"
                onRetry={() => void reload()}
              />
            )}
            {failure && !confirm && (
              <p role="alert" className="text-destructive">
                {failure}
              </p>
            )}
            {profiles && data.enabled && (
              <EnvironmentCard
                name="节点默认"
                badge={<Badge variant="outline">内置</Badge>}
                environment={{}}
                images={data.images}
              >
                <Button
                  nativeButton={false}
                  size="sm"
                  variant="ghost"
                  render={<Link to="/sandboxes/images" />}
                >
                  <BoxesIcon aria-hidden />
                  管理镜像
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setDraft({ name: "节点默认副本", environment: {} })
                  }
                >
                  <CopyIcon aria-hidden />
                  复制为模板
                </Button>
              </EnvironmentCard>
            )}
            {profiles && data.enabled && <ProfileStarters create={setDraft} />}
            {/* A linked template must be visible before the focus effect runs. */}
            {profiles && data.profiles.length > 0 && (
              <Accordion defaultValue={profileId ? ["profiles"] : []}>
                <AccordionItem
                  value="profiles"
                  className="motion-reduce:*:data-[slot=accordion-content]:animate-none"
                >
                  <AccordionTrigger>自定义模板</AccordionTrigger>
                  {/* Keep the list's search and filter state when the panel closes. */}
                  <AccordionContent keepMounted className="px-1 pt-1">
                    <SandboxList
                      columns
                      items={data.profiles}
                      groups={{ enabled: "启用中", disabled: "已停用" }}
                      groupOf={(profile) =>
                        profile.enabled ? "enabled" : "disabled"
                      }
                      searchText={(profile) =>
                        profile.name +
                        " " +
                        (profile.environment.image || data.images[0] || "")
                      }
                      placeholder="搜索模板或镜像"
                    >
                      {(profile) => (
                        <EnvironmentCard
                          key={profile.id}
                          targetRef={
                            profile.id === profileId ? profileCard : undefined
                          }
                          name={profile.name}
                          version={profile.version}
                          environment={profile.environment}
                          images={data.images}
                          badge={
                            <Badge
                              variant={
                                profile.enabled
                                  ? "success-light"
                                  : "primary-light"
                              }
                            >
                              {profile.enabled ? "启用中" : "已停用"}
                            </Badge>
                          }
                        >
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={!data.enabled || busy}
                            onClick={() =>
                              setDraft({
                                profile,
                                name: profile.name,
                                environment: profile.environment,
                              })
                            }
                          >
                            <PencilIcon aria-hidden />
                            编辑
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={!data.enabled || busy}
                            onClick={() =>
                              setDraft({
                                name: profile.name.slice(0, 60) + " 副本",
                                environment: profile.environment,
                              })
                            }
                          >
                            <CopyIcon aria-hidden />
                            复制
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy || !data.enabled}
                            onClick={() =>
                              profile.enabled
                                ? requestConfirmation({
                                    title: "停用「" + profile.name + "」？",
                                    description:
                                      "工作区和构建将无法再选择这个模板。已套用的配置会保留。",
                                    label: "停用",
                                    run: () => sandboxApi.toggle(profile),
                                  })
                                : void execute(
                                    () => sandboxApi.toggle(profile),
                                    "模板已启用"
                                  )
                            }
                          >
                            {profile.enabled ? "停用" : "启用"}
                          </Button>
                          {!profile.enabled && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() =>
                                requestConfirmation({
                                  title: "删除「" + profile.name + "」？",
                                  description:
                                    "此操作无法撤销。已套用的工作区和构建配置会保留。",
                                  label: "删除",
                                  run: () => sandboxApi.remove(profile),
                                })
                              }
                            >
                              删除
                            </Button>
                          )}
                        </EnvironmentCard>
                      )}
                    </SandboxList>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            )}
            {images && data.enabled && (
              <ImageList
                catalog={data}
                onSaved={reload}
                busy={busy}
                create={(image) =>
                  setDraft({ name: "", environment: { image } })
                }
                revoke={(grant) =>
                  requestConfirmation({
                    title: "移除自定义镜像？",
                    description:
                      grant.name +
                      " 将无法用于新启动的沙箱。请先更新引用配置。现有实例和本地镜像会保留。",
                    label: "移除镜像",
                    run: () => sandboxApi.revoke(grant),
                  })
                }
              />
            )}
            {workspaces &&
              data.enabled &&
              (workspaceId && !ws ? (
                <Empty>
                  <EmptyTitle>找不到该工作区</EmptyTitle>
                  <Button
                    nativeButton={false}
                    size="sm"
                    render={<Link to="/sandboxes" />}
                  >
                    返回工作区环境
                  </Button>
                </Empty>
              ) : data.workspaces.length === 0 ? (
                <Empty>
                  <EmptyTitle>暂无工作区</EmptyTitle>
                  <div className="flex items-center gap-2">
                    {refreshButton}
                    <Button
                      nativeButton={false}
                      size="sm"
                      render={<Link to="/agent" />}
                    >
                      前往 Agent 创建
                    </Button>
                  </div>
                </Empty>
              ) : (
                ws && (
                  <WorkspaceTools
                    key={ws.id}
                    workspace={ws}
                    images={data.images}
                    refreshButton={refreshButton}
                    revision={revision}
                    busy={busy}
                    setBusy={setBusy}
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => setSettings(ws)}
                    >
                      <Settings2Icon aria-hidden />
                      配置环境
                    </Button>
                    {ws.active ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setServices(ws)}
                        >
                          <ScrollTextIcon aria-hidden />
                          服务日志
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => stop(ws)}
                        >
                          <SquareIcon aria-hidden />
                          停止
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setStarting(ws.id)
                          void execute(
                            () => sandboxApi.start(ws.id),
                            "沙箱已启动"
                          )
                        }}
                      >
                        {starting === ws.id ? (
                          <Spinner
                            aria-label="启动中"
                            className="motion-reduce:animate-none"
                          />
                        ) : (
                          <PlayIcon aria-hidden />
                        )}
                        启动沙箱
                      </Button>
                    )}
                  </WorkspaceTools>
                )
              ))}
            {running && data.enabled && (
              <RunningInstances
                instances={data.instances}
                workspaces={data.workspaces}
                stop={stop}
                services={setServices}
              />
            )}
            {draft && (
              <ProfileDialog
                draft={draft}
                images={data.images}
                managed={data.managed}
                close={() => setDraft(undefined)}
                onSaved={reload}
              />
            )}
            {settings && (
              <WorkspaceEnvironmentDialog
                workspace={settings}
                onClose={() => setSettings(undefined)}
                onSaved={() => {
                  refresh((n) => n + 1)
                  void reload()
                }}
              />
            )}
            {services && (
              <ServicesDialog
                workspace={services}
                close={() => setServices(undefined)}
              />
            )}
          </>
        )}
      </div>
      {confirm && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) {
              setConfirm(undefined)
              setFailure("")
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="break-all">
                {confirm.title}
              </AlertDialogTitle>
              <AlertDialogDescription className="break-all">
                {confirm.description}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {failure && (
              <p role="alert" className="text-sm text-destructive">
                {failure}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => void execute(confirm.run, "已" + confirm.label)}
              >
                {busy ? "处理中…" : confirm.label}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  )
}
