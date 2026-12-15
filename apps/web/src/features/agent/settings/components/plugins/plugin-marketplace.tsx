import { useEffect, useId, useReducer, useRef, useState } from "react"
import { useSearchParams } from "react-router"
import {
  ActivityIcon,
  BookOpenIcon,
  CodeIcon,
  DatabaseIcon,
  FolderIcon,
  PackageIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import {
  pluginApi,
  type LocalSkill,
  type PluginCatalog,
  type PluginInstall,
  type PluginPreview,
  type PluginSource,
  type PreviewInput,
} from "../../api/plugin-api"
import { useSettingsAction } from "../../model/settings-state"
import { PluginDetailSheet } from "./plugin-detail-sheet"
import { GithubDark } from "@/components/ui/svgs/githubDark"
import { GithubLight } from "@/components/ui/svgs/githubLight"
import { PluginPreviewSheet } from "./plugin-preview-sheet"
import { AVAILABILITY, CONNECTION, STATUS } from "./plugin-labels"

const TABS = [
  { id: "skills", label: "技能", placeholder: "搜索技能名称、说明或来源…" },
  { id: "mcp", label: "MCP", placeholder: "搜索 MCP 服务名称或地址…" },
  { id: "market", label: "插件市场", placeholder: "搜索市场插件或来源…" },
] as const

type TabId = (typeof TABS)[number]["id"]
type SkillFilter = "all" | "ready" | "attention"
type AddMode = "github" | "mcp" | "config"

const ADD_TITLES: Record<AddMode, string> = {
  github: "从 GitHub 添加",
  mcp: "添加 MCP 服务",
  config: "粘贴 MCP 配置",
}

const TAB_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const

type Data = {
  installs: PluginInstall[]
  sources: PluginSource[]
  catalog: PluginCatalog
  skills: LocalSkill[]
}

/** 插件市场：统一头部与分组标签导航，技能/MCP 支持一键开关与分组卡片网格，变更后以服务端为准整体刷新。 */
export function PluginMarketplace() {
  const [params, setParams] = useSearchParams()
  const reduced = Boolean(useReducedMotion())
  const tab: TabId =
    TABS.find((entry) => entry.id === params.get("tab"))?.id ?? "skills"
  const [search, setSearch] = useState("")
  const [skillFilter, setSkillFilter] = useState<SkillFilter>("all")
  const [data, setData] = useState<Data | null>(null)
  const [loadError, setLoadError] = useState("")
  const [revision, reload] = useReducer((value: number) => value + 1, 0)
  const [preview, setPreview] = useState<PluginPreview | null>(null)
  const [detail, setDetail] = useState<PluginInstall | null>(null)
  const [detailSkill, setDetailSkill] = useState<string | undefined>(undefined)
  const [adding, setAdding] = useState<AddMode | null>(null)
  const openDetail = (install: PluginInstall, skillName?: string) => {
    setDetail(install)
    setDetailSkill(skillName)
  }
  const action = useSettingsAction()
  const upload = useRef<HTMLInputElement>(null)
  const query = search.trim().toLocaleLowerCase()

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    Promise.all([
      pluginApi.installs(signal),
      pluginApi.sources(signal),
      pluginApi.catalog(signal, {}),
      pluginApi.localSkills(signal),
    ])
      .then(([installs, sources, catalog, skills]) => {
        if (signal.aborted) return
        setData({ installs, sources, catalog, skills })
        setLoadError("")
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setLoadError(error instanceof Error ? error.message : "加载失败")
      })
    return () => controller.abort()
  }, [revision])

  const changeTab = (value: TabId) => {
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.set("tab", value)
      return next
    })
  }

  /** 运行列表上的动作；失败以提示呈现，成功后刷新全部数据。 */
  const perform = async <T,>(
    work: (signal: AbortSignal) => Promise<T>,
    done?: (value: T) => void
  ) => {
    const result = await action.run(work)
    if (!result) return
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    done?.(result.data)
    reload()
  }

  const openPreview = (input: PreviewInput) =>
    perform((signal) => pluginApi.preview(signal, input), setPreview)

  const uploadFile = (file: File | undefined) => {
    if (upload.current) upload.current.value = ""
    if (file)
      void perform(
        (signal) => pluginApi.previewUpload(signal, file),
        setPreview
      )
  }

  /** 快捷切换单个技能或 MCP 服务的启停，免去进入侧边抽屉的二次操作。 */
  const toggleComponent = (
    install: PluginInstall,
    componentKey: string,
    nextEnabled: boolean
  ) => {
    const singleItem =
      install.kind === "local_skill" || install.kind === "connection"
    const change = singleItem
      ? { enabled: nextEnabled }
      : nextEnabled && !install.enabled
        ? { enabled: true, components: { [componentKey]: true } }
        : { components: { [componentKey]: nextEnabled } }
    void perform(
      (signal) => pluginApi.configure(signal, install, change),
      () => toast.success(nextEnabled ? "已启用" : "已停用")
    )
  }

  const matches = (...values: (string | undefined)[]) =>
    !query || values.join(" ").toLocaleLowerCase().includes(query)

  const direct = data?.installs.filter(
    (item) =>
      item.kind === "package" &&
      !data.sources.some((source) => source.id === item.sourceId) &&
      matches(item.title, item.entry, item.description)
  )
  const catalog = data?.catalog.items.filter((item) =>
    matches(item.title, item.name, item.description, item.sourceTitle)
  )

  const allSkills = data
    ? [
        ...data.installs.flatMap((install) =>
          install.skills
            .filter((skill) =>
              matches(skill.name, skill.description, install.title)
            )
            .map((skill) => {
              const state =
                !install.enabled || !skill.enabled
                  ? AVAILABILITY.disabled
                  : skill.available
                    ? STATUS.ready
                    : skill.status !== "ready"
                      ? (STATUS[skill.status] ?? STATUS.unsupported)
                      : STATUS.needs_setup
              const ready = install.enabled && skill.enabled && skill.available
              return {
                kind: "installed" as const,
                groupKey: install.kind === "local_skill" ? "local" : install.id,
                groupLabel:
                  install.kind === "local_skill" ? "本地技能" : install.title,
                install,
                skill,
                state,
                ready,
              }
            })
        ),
        ...data.skills
          .filter(
            (directory) => !directory.installId && matches(directory.name)
          )
          .map((directory) => ({
            kind: "directory" as const,
            groupKey: "unimported",
            groupLabel: "待启用本地目录",
            directory,
            ready: false,
          })),
      ]
    : undefined

  const filteredSkills = allSkills?.filter((entry) => {
    if (skillFilter === "ready") return entry.ready
    if (skillFilter === "attention") return !entry.ready
    return true
  })

  // 将技能按所属来源/插件包归组，避免每张卡片重复堆砌来源标签
  const skillGroups = (() => {
    if (!filteredSkills?.length) return []
    const map = new Map<
      string,
      { key: string; label: string; items: typeof filteredSkills }
    >()
    for (const item of filteredSkills) {
      let group = map.get(item.groupKey)
      if (!group) {
        group = { key: item.groupKey, label: item.groupLabel, items: [] }
        map.set(item.groupKey, group)
      }
      group.items.push(item)
    }
    return [...map.values()]
  })()

  const servers = data?.installs.flatMap((install) =>
    install.servers
      .filter((server) => matches(server.name, server.url, install.title))
      .map((server) => ({ install, server }))
  )

  const installById = new Map(data?.installs.map((item) => [item.id, item]))
  const currentTabMeta = TABS.find((entry) => entry.id === tab) ?? TABS[0]

  const tabCount = (id: TabId) => {
    if (!data) return null
    if (id === "skills") return allSkills?.length ?? 0
    if (id === "mcp") return servers?.length ?? 0
    return (catalog?.length ?? 0) + (direct?.length ?? 0)
  }

  return (
    <>
      {/* 顶部标题区：左标题与简述，右主操作入口 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-base font-semibold tracking-tight">插件市场</h1>
          <p className="text-xs text-muted-foreground">
            管理已安装的技能、MCP 服务与市场插件来源
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {action.pending && <Spinner aria-label="正在处理" />}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button type="button" size="sm" disabled={action.pending} />
              }
            >
              <PlusIcon aria-hidden="true" />
              添加插件
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => setAdding("github")}>
                <GithubLight aria-hidden="true" className="dark:hidden" />
                <GithubDark aria-hidden="true" className="hidden dark:block" />
                {ADD_TITLES.github}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => upload.current?.click()}>
                <UploadIcon aria-hidden="true" />
                上传 ZIP 包
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setAdding("mcp")}>
                <DatabaseIcon aria-hidden="true" />
                {ADD_TITLES.mcp}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setAdding("config")}>
                <CodeIcon aria-hidden="true" />
                {ADD_TITLES.config}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input
            ref={upload}
            type="file"
            accept=".zip,application/zip"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => uploadFile(event.target.files?.[0])}
          />
        </div>
      </div>

      {/* 导航与筛选工具栏：左分段标签（带平滑滑块），右搜索与技能状态筛选 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="插件分组"
          className="inline-flex items-center rounded-lg bg-muted p-0.5"
        >
          {TABS.map((entry) => {
            const selected = entry.id === tab
            const count = tabCount(entry.id)
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => changeTab(entry.id)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  selected
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {selected && (
                  <motion.span
                    layoutId="plugins-tab-pill"
                    aria-hidden="true"
                    className="absolute inset-0 rounded-md bg-background shadow-2xs"
                    transition={reduced ? { duration: 0 } : TAB_SPRING}
                  />
                )}
                <span className="relative z-10">{entry.label}</span>
                {count !== null && (
                  <span className="relative z-10 text-xs text-muted-foreground tabular-nums">
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {tab === "skills" && data && (allSkills?.length ?? 0) > 0 && (
            <div
              role="group"
              aria-label="按技能状态筛选"
              className="inline-flex items-center rounded-lg bg-muted p-0.5"
            >
              {(
                [
                  ["all", "全部"],
                  ["ready", "可用"],
                  ["attention", "停用/异常"],
                ] as const
              ).map(([id, label]) => {
                const active = skillFilter === id
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSkillFilter(id)}
                    className={cn(
                      "relative rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                      active
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="skills-filter-pill"
                        aria-hidden="true"
                        className="absolute inset-0 rounded-md bg-background shadow-2xs"
                        transition={reduced ? { duration: 0 } : TAB_SPRING}
                      />
                    )}
                    <span className="relative z-10">{label}</span>
                  </button>
                )
              })}
            </div>
          )}

          <InputGroup className="w-full sm:w-64">
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              placeholder={currentTabMeta.placeholder}
              aria-label={currentTabMeta.placeholder}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <InputGroupAddon align="inline-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="清除搜索"
                  onClick={() => setSearch("")}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>
      </div>

      {/* 主内容区：带平滑淡入位移切换 */}
      {!data && !loadError && (
        <div
          role="status"
          aria-label="正在加载插件"
          className="grid grid-cols-1 gap-3 md:grid-cols-2"
        >
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      )}

      {loadError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            {loadError}
            <Button type="button" size="sm" variant="outline" onClick={reload}>
              重试
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {data && (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${tab}:${tab === "skills" ? skillFilter : ""}`}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    y: -4,
                    transition: { duration: 0.1, ease: REVEAL_EASE },
                  }
            }
            transition={
              reduced ? { duration: 0 } : { duration: 0.2, ease: REVEAL_EASE }
            }
            className="flex flex-col gap-6"
          >
            {/* 技能标签页：按来源分组 + 双列卡片网格 + 一键开关 */}
            {tab === "skills" &&
              (skillGroups.length === 0 ? (
                <EmptyStateCard
                  title={
                    query || skillFilter !== "all"
                      ? "没有符合条件的技能"
                      : "暂无已安装技能"
                  }
                  actionLabel={
                    query || skillFilter !== "all" ? "重置筛选" : "浏览插件市场"
                  }
                  onAction={() => {
                    if (query || skillFilter !== "all") {
                      setSearch("")
                      setSkillFilter("all")
                    } else {
                      changeTab("market")
                    }
                  }}
                />
              ) : (
                skillGroups.map((group) => (
                  <section
                    key={group.key}
                    aria-label={group.label}
                    className="flex flex-col gap-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h2 className="text-xs font-medium text-muted-foreground">
                          {group.label}
                        </h2>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {group.items.length}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {group.items.map((entry) => {
                        if (entry.kind === "directory") {
                          const { directory } = entry
                          return (
                            <PluginCard
                              key={`dir:${directory.name}`}
                              icon={
                                <FolderIcon
                                  aria-hidden="true"
                                  className="size-4 text-muted-foreground"
                                />
                              }
                              title={directory.name}
                              status={<Badge variant="outline">未启用</Badge>}
                              description={directory.path}
                              footer={
                                <div className="flex w-full items-center justify-end gap-2">
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost"
                                    disabled={action.pending}
                                    onClick={() =>
                                      void perform(
                                        (signal) =>
                                          pluginApi.deleteSkill(
                                            signal,
                                            directory.name
                                          ),
                                        () => toast.success("已删除技能目录")
                                      )
                                    }
                                  >
                                    <Trash2Icon aria-hidden="true" />
                                    删除
                                  </Button>
                                  <Button
                                    type="button"
                                    size="xs"
                                    disabled={action.pending}
                                    onClick={() =>
                                      void perform(
                                        (signal) =>
                                          pluginApi.importSkill(
                                            signal,
                                            directory.name
                                          ),
                                        setDetail
                                      )
                                    }
                                  >
                                    启用
                                  </Button>
                                </div>
                              }
                            />
                          )
                        }
                        const { install, skill, state } = entry
                        const isEnabled = install.enabled && skill.enabled
                        const canToggle =
                          skill.status !== "unsupported" &&
                          skill.status !== "blocked"
                        return (
                          <PluginCard
                            key={`${install.id}/${skill.key}`}
                            icon={
                              <BookOpenIcon
                                aria-hidden="true"
                                className="size-4 text-muted-foreground"
                              />
                            }
                            title={skill.name}
                            status={
                              <Badge variant={state.tone}>{state.label}</Badge>
                            }
                            description={skill.reason || skill.description}
                            onOpen={() => openDetail(install, skill.name)}
                            footer={
                              <div className="flex w-full items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  {canToggle && (
                                    <Switch
                                      size="sm"
                                      checked={isEnabled}
                                      disabled={action.pending}
                                      aria-label={`${isEnabled ? "停用" : "启用"} ${skill.name}`}
                                      onCheckedChange={(checked) =>
                                        toggleComponent(
                                          install,
                                          skill.key,
                                          checked
                                        )
                                      }
                                    />
                                  )}
                                  <span className="text-xs text-muted-foreground">
                                    {canToggle
                                      ? isEnabled
                                        ? "已开启"
                                        : "已停用"
                                      : "不可切换"}
                                  </span>
                                </div>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  onClick={() =>
                                    openDetail(install, skill.name)
                                  }
                                  aria-label={`管理 ${skill.name}`}
                                >
                                  <Settings2Icon aria-hidden="true" />
                                  管理
                                </Button>
                              </div>
                            }
                          />
                        )
                      })}
                    </div>
                  </section>
                ))
              ))}

            {/* MCP 标签页：双列卡片网格 + 一键开关 + 快速测试连接 */}
            {tab === "mcp" &&
              (!servers?.length ? (
                <EmptyStateCard
                  title={query ? "未找到 MCP 服务" : "尚未添加 MCP 服务"}
                  actionLabel={query ? "清除搜索" : "添加 MCP 服务"}
                  onAction={() => (query ? setSearch("") : setAdding("mcp"))}
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {servers.map(({ install, server }) => {
                    const connection = server.connection
                    const granted =
                      connection?.tools.filter((tool) => tool.grant).length ?? 0
                    const isEnabled = install.enabled && server.enabled
                    const canToggle =
                      server.status !== "unsupported" &&
                      server.status !== "blocked"
                    const state = !isEnabled
                      ? AVAILABILITY.disabled
                      : server.status === "unsupported" ||
                          server.status === "blocked"
                        ? STATUS[server.status]
                        : connection?.auth === "bearer" &&
                            !connection.hasCredential
                          ? STATUS.needs_setup
                          : connection?.status === "ready" && granted === 0
                            ? CONNECTION.ungranted
                            : (CONNECTION[connection?.status ?? "untested"] ??
                              CONNECTION.untested)
                    const meta = [
                      install.kind === "connection"
                        ? "手动添加"
                        : install.title,
                      connection?.tools.length
                        ? `${granted}/${connection.tools.length} 个工具已授权`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                    return (
                      <PluginCard
                        key={`${install.id}/${server.key}`}
                        icon={
                          <DatabaseIcon
                            aria-hidden="true"
                            className="size-4 text-muted-foreground"
                          />
                        }
                        title={server.name}
                        subtitle={meta}
                        status={
                          <Badge variant={state.tone}>{state.label}</Badge>
                        }
                        description={
                          server.reason || connection?.lastError || server.url
                        }
                        onOpen={() => openDetail(install)}
                        footer={
                          <div className="flex w-full items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {canToggle && (
                                <Switch
                                  size="sm"
                                  checked={isEnabled}
                                  disabled={action.pending}
                                  aria-label={`${isEnabled ? "停用" : "启用"} ${server.name}`}
                                  onCheckedChange={(checked) =>
                                    toggleComponent(
                                      install,
                                      server.key,
                                      checked
                                    )
                                  }
                                />
                              )}
                              <span className="text-xs text-muted-foreground">
                                {canToggle
                                  ? isEnabled
                                    ? "已开启"
                                    : "已停用"
                                  : "不可切换"}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              {connection && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={action.pending}
                                  onClick={() =>
                                    void perform(
                                      (signal) =>
                                        pluginApi.testConnection(
                                          signal,
                                          connection
                                        ),
                                      () => toast.success("连接测试完成")
                                    )
                                  }
                                >
                                  <ActivityIcon aria-hidden="true" />
                                  测试
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => openDetail(install)}
                                aria-label={`配置 ${server.name}`}
                              >
                                <Settings2Icon aria-hidden="true" />
                                配置
                              </Button>
                            </div>
                          </div>
                        }
                      />
                    )
                  })}
                </div>
              ))}

            {/* 插件市场标签页：来源分组 + 双列卡片网格 */}
            {tab === "market" &&
              (data.sources.length === 0 && !direct?.length ? (
                <EmptyStateCard
                  title="尚未添加插件市场"
                  actionLabel={ADD_TITLES.github}
                  onAction={() => setAdding("github")}
                />
              ) : (
                <>
                  {data.sources.map((source) => {
                    const items = catalog?.filter(
                      (item) => item.sourceId === source.id
                    )
                    if (query && !items?.length) return null
                    return (
                      <section
                        key={source.id}
                        aria-label={`${source.title || source.repo}市场`}
                        className="flex flex-col gap-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <h2 className="truncate text-sm font-medium">
                              {source.title || source.repo}
                            </h2>
                            <Badge variant="outline">{source.format}</Badge>
                            <span className="truncate text-xs text-muted-foreground">
                              {source.lastError ||
                                `${source.repo}@${source.ref}`}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              aria-label={`刷新 ${source.repo}`}
                              disabled={action.pending}
                              onClick={() =>
                                void perform((signal) =>
                                  pluginApi.refreshSource(signal, source.id)
                                )
                              }
                            >
                              <RefreshCwIcon aria-hidden="true" />
                              刷新
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              aria-label={`移除来源 ${source.repo}`}
                              disabled={action.pending}
                              onClick={() =>
                                void perform((signal) =>
                                  pluginApi.removeSource(signal, source.id)
                                )
                              }
                            >
                              <XIcon aria-hidden="true" />
                              移除
                            </Button>
                          </div>
                        </div>
                        {!items?.length ? (
                          <EmptyStateCard
                            title="该市场暂无可用插件"
                            actionLabel="刷新来源"
                            onAction={() =>
                              void perform((signal) =>
                                pluginApi.refreshSource(signal, source.id)
                              )
                            }
                          />
                        ) : (
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            {items.map((item) => {
                              const installed = item.installId
                                ? installById.get(item.installId)
                                : undefined
                              const status = installed
                                ? (AVAILABILITY[installed.availability] ??
                                  AVAILABILITY.disabled)
                                : (STATUS[item.status] ?? STATUS.unsupported)
                              const install = () =>
                                void openPreview({
                                  sourceId: item.sourceId,
                                  entry: item.name,
                                })
                              return (
                                <PluginCard
                                  key={item.name}
                                  icon={
                                    <PackageIcon
                                      aria-hidden="true"
                                      className="size-4 text-muted-foreground"
                                    />
                                  }
                                  title={item.title || item.name}
                                  subtitle={installed?.release ?? item.version}
                                  status={
                                    installed || item.status !== "ready" ? (
                                      <Badge variant={status.tone}>
                                        {status.label}
                                      </Badge>
                                    ) : undefined
                                  }
                                  description={item.reason || item.description}
                                  onOpen={() =>
                                    installed
                                      ? openDetail(installed)
                                      : install()
                                  }
                                  footer={
                                    <div className="flex w-full items-center justify-end gap-2">
                                      {installed ? (
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="outline"
                                          onClick={() => openDetail(installed)}
                                          aria-label={`管理 ${item.title || item.name}`}
                                        >
                                          <Settings2Icon aria-hidden="true" />
                                          管理
                                        </Button>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="xs"
                                          disabled={
                                            action.pending ||
                                            item.status === "blocked" ||
                                            item.status === "unsupported"
                                          }
                                          onClick={install}
                                          aria-label={`安装 ${item.title || item.name}`}
                                        >
                                          安装
                                        </Button>
                                      )}
                                    </div>
                                  }
                                />
                              )
                            })}
                          </div>
                        )}
                      </section>
                    )
                  })}

                  {direct && direct.length > 0 && (
                    <section
                      aria-label="直接安装"
                      className="flex flex-col gap-3"
                    >
                      <h2 className="text-sm font-medium">直接安装</h2>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {direct.map((item) => {
                          const state =
                            AVAILABILITY[item.availability] ??
                            AVAILABILITY.disabled
                          return (
                            <PluginCard
                              key={item.id}
                              icon={
                                <PackageIcon
                                  aria-hidden="true"
                                  className="size-4 text-muted-foreground"
                                />
                              }
                              title={item.title}
                              subtitle={item.release}
                              status={
                                <Badge variant={state.tone}>
                                  {state.label}
                                </Badge>
                              }
                              description={
                                item.description ||
                                item.origin.repo ||
                                item.origin.upload
                              }
                              onOpen={() => openDetail(item)}
                              footer={
                                <div className="flex w-full items-center justify-end">
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    onClick={() => openDetail(item)}
                                    aria-label={`管理 ${item.title}`}
                                  >
                                    <Settings2Icon aria-hidden="true" />
                                    管理
                                  </Button>
                                </div>
                              }
                            />
                          )
                        })}
                      </div>
                    </section>
                  )}

                  {query && !catalog?.length && !direct?.length && (
                    <EmptyStateCard
                      title="未找到匹配的插件"
                      actionLabel="清除搜索"
                      onAction={() => setSearch("")}
                    />
                  )}
                </>
              ))}
          </motion.div>
        </AnimatePresence>
      )}

      <AddDialog
        mode={adding}
        onClose={() => setAdding(null)}
        onPreview={(next) => {
          setAdding(null)
          setPreview(next)
        }}
        onSource={() => {
          setAdding(null)
          toast.success("已识别为插件市场，已添加到插件市场")
          changeTab("market")
          reload()
        }}
      />
      <PluginPreviewSheet
        preview={preview}
        onClose={() => setPreview(null)}
        onInstalled={(install) => {
          setPreview(null)
          openDetail(install)
          reload()
        }}
      />
      <PluginDetailSheet
        install={detail}
        focusSkill={detailSkill}
        onChange={(install) => {
          setDetail(install)
          reload()
        }}
        onRemoved={() => {
          setDetail(null)
          setDetailSkill(undefined)
          reload()
        }}
        onPreview={(next) => {
          setDetail(null)
          setDetailSkill(undefined)
          setPreview(next)
        }}
        onClose={() => {
          setDetail(null)
          setDetailSkill(undefined)
        }}
      />
    </>
  )
}

/** 统一空态提示卡。 */
function EmptyStateCard({
  title,
  actionLabel,
  onAction,
}: {
  title: string
  actionLabel: string
  onAction: () => void
}) {
  return (
    <Empty role="status">
      <EmptyHeader>
        <EmptyMedia>
          <PackageIcon
            aria-hidden="true"
            className="size-6 text-muted-foreground"
          />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button type="button" size="sm" variant="outline" onClick={onAction}>
          {actionLabel}
        </Button>
      </EmptyContent>
    </Empty>
  )
}

/** 统一插件卡片：主体区域点击打开详情，底部独立承载快捷开关与操作按钮。 */
function PluginCard({
  icon,
  title,
  subtitle,
  status,
  description,
  onOpen,
  footer,
}: {
  icon: React.ReactNode
  title: string
  subtitle?: string
  status?: React.ReactNode
  description?: string
  onOpen?: () => void
  footer: React.ReactNode
}) {
  return (
    <Card
      size="sm"
      className="group relative flex h-full flex-col justify-between transition-colors hover:bg-muted/25"
    >
      <CardContent className="flex flex-1 flex-col justify-between gap-3">
        <div className="relative flex flex-col gap-2">
          {onOpen && (
            <button
              type="button"
              aria-label={`查看 ${title}`}
              className="absolute -inset-2 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={onOpen}
            />
          )}
          <div className="pointer-events-none flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 transition-colors group-hover:border-foreground/15 group-hover:bg-background">
                {icon}
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-medium text-foreground">
                  {title}
                </span>
                {subtitle && (
                  <span className="truncate text-xs text-muted-foreground">
                    {subtitle}
                  </span>
                )}
              </div>
            </div>
            {status && <div className="shrink-0">{status}</div>}
          </div>
          {description && (
            <p className="pointer-events-none line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        <div className="relative z-10 flex items-center border-t border-border/60 pt-2.5">
          {footer}
        </div>
      </CardContent>
    </Card>
  )
}

/** 添加入口：来源直接保存，其余方式都先生成预览再由用户确认安装。 */
function AddDialog({
  mode,
  onClose,
  onPreview,
  onSource,
}: {
  mode: AddMode | null
  onClose: () => void
  onPreview: (preview: PluginPreview) => void
  onSource: () => void
}) {
  const id = useId()
  const action = useSettingsAction()
  const [error, setError] = useState("")
  const [auth, setAuth] = useState<"none" | "bearer">("none")
  const submit = async (form: FormData) => {
    const text = (name: string) => String(form.get(name) ?? "").trim()
    setError("")
    // The server decides by content: a marketplace root becomes a source, anything else opens the install preview.
    if (mode === "github") {
      const result = await action.run((signal) =>
        pluginApi.addFromGitHub(signal, text("url"), text("ref"))
      )
      if (!result) return
      if ("error" in result) setError(result.error)
      else if ("source" in result.data) onSource()
      else onPreview(result.data.preview)
      return
    }
    const input: PreviewInput =
      mode === "mcp"
        ? { mcp: { name: text("name"), url: text("url"), auth } }
        : { mcpConfig: text("config") }
    const result = await action.run((signal) =>
      pluginApi.preview(signal, input)
    )
    if (!result) return
    if ("error" in result) setError(result.error)
    else onPreview(result.data)
  }
  const close = (open: boolean) => {
    if (open) return
    action.cancel()
    setError("")
    setAuth("none")
    onClose()
  }

  return (
    <Dialog open={mode !== null} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{mode && ADD_TITLES[mode]}</DialogTitle>
        </DialogHeader>
        <form
          key={mode}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit(new FormData(event.currentTarget))
          }}
        >
          {mode === "mcp" && (
            <Field>
              <FieldLabel htmlFor={`${id}-name`}>名称</FieldLabel>
              <Input
                id={`${id}-name`}
                name="name"
                className="text-sm"
                maxLength={64}
                pattern="[a-z0-9][a-z0-9_\-]*"
                placeholder="例如：linear"
                required
              />
            </Field>
          )}
          {mode !== "config" && (
            <Field>
              <FieldLabel htmlFor={`${id}-url`}>
                {mode === "mcp" ? "服务地址" : "GitHub 地址"}
              </FieldLabel>
              <Input
                id={`${id}-url`}
                name="url"
                type="url"
                className="text-sm"
                maxLength={mode === "mcp" ? 2000 : 500}
                placeholder={
                  mode === "mcp"
                    ? "https://example.com/mcp"
                    : "https://github.com/owner/repo"
                }
                required
              />
            </Field>
          )}
          {mode === "github" && (
            <Field>
              <FieldLabel htmlFor={`${id}-ref`}>
                分支、标签或提交（选填）
              </FieldLabel>
              <Input
                id={`${id}-ref`}
                name="ref"
                className="text-sm"
                maxLength={200}
                placeholder="例如：main、v1.2.0 或提交 SHA"
              />
            </Field>
          )}
          {mode === "mcp" && (
            <Field orientation="horizontal">
              <input
                id={`${id}-auth`}
                type="checkbox"
                className="size-4"
                checked={auth === "bearer"}
                onChange={(event) =>
                  setAuth(event.target.checked ? "bearer" : "none")
                }
              />
              <FieldLabel htmlFor={`${id}-auth`}>
                需要访问令牌（安装后填写）
              </FieldLabel>
            </Field>
          )}
          {mode === "config" && (
            <Field>
              <FieldLabel htmlFor={`${id}-config`}>mcp.json</FieldLabel>
              <Textarea
                id={`${id}-config`}
                name="config"
                className="min-h-40 font-mono text-sm"
                maxLength={65536}
                placeholder='{"mcpServers": {"name": {"url": "https://…"}}}'
                required
              />
            </Field>
          )}
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="submit" size="sm" disabled={action.pending}>
              {action.pending && <Spinner aria-label="正在处理" />}
              下一步
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
