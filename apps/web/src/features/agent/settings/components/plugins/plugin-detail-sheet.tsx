import { useEffect, useId, useRef, useState } from "react"
import { cjk } from "@streamdown/cjk"
import { createCodePlugin } from "@streamdown/code"
import {
  ActivityIcon,
  BookOpenIcon,
  ChevronDownIcon,
  DatabaseIcon,
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  LinkIcon,
  PackageIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
  UnplugIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import type { StreamdownProps } from "streamdown"
import { MessageResponse } from "@/components/ai-elements/message"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import {
  FloatingSheet,
  FloatingSheetFooter,
} from "@/components/shared/floating-sheet"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import markdownStyles from "@/features/agent/workspace/styles/agent-markdown.module.css"
import { cn } from "@/lib/utils"
import {
  pluginApi,
  type PluginConnection,
  type PluginGrant,
  type PluginInstall,
  type PluginPreview,
} from "../../api/plugin-api"
import { useSettingsAction } from "../../model/settings-state"
import {
  AVAILABILITY,
  CONNECTION,
  KIND_LABEL,
  STATUS,
  shortDigest,
} from "./plugin-labels"

type GrantOptionValue = "none" | "sensitive" | "read"

const GRANT_OPTIONS: { value: GrantOptionValue; label: string }[] = [
  { value: "none", label: "禁止调用" },
  { value: "sensitive", label: "每次确认" },
  { value: "read", label: "直接调用" },
]

const SKILL_MARKDOWN_PLUGINS: NonNullable<StreamdownProps["plugins"]> = {
  code: createCodePlugin({ themes: ["github-light", "github-dark"] }),
  cjk,
}

const SKILL_MARKDOWN_CONTROLS: NonNullable<StreamdownProps["controls"]> = {
  code: true,
  table: true,
}

type SkillDocState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; body: string; resources: string[] }

/** 提取标题副文案：三类抽屉统一展示类型与精简来源/版本信息。 */
function formatHeaderMeta(install: PluginInstall): string {
  const parts: string[] = [KIND_LABEL[install.kind]]
  if (install.kind === "connection") {
    const url = install.servers[0]?.connection?.url || install.servers[0]?.url
    if (url) {
      try {
        parts.push(new URL(url).host)
      } catch {
        parts.push(url)
      }
    }
    return parts.join(" · ")
  }
  if (install.release) {
    parts.push(
      install.digest
        ? `${install.release} (${shortDigest(install.digest)})`
        : install.release
    )
  }
  if (install.origin.repo) {
    parts.push(
      install.origin.path
        ? `${install.origin.repo}/${install.origin.path}`
        : install.origin.repo
    )
  } else if (install.path) {
    parts.push(install.path)
  }
  return parts.join(" · ")
}

/** 安装详情：技能、MCP 连接与插件包共用同一套头部、分节与底部结构；打开技能详情即自动展开并渲染 SKILL.md。 */
export function PluginDetailSheet({
  install,
  focusSkill,
  onChange,
  onRemoved,
  onPreview,
  onClose,
}: {
  install: PluginInstall | null
  focusSkill?: string
  onChange: (install: PluginInstall) => void
  onRemoved: () => void
  onPreview: (preview: PluginPreview) => void
  onClose: () => void
}) {
  const action = useSettingsAction()
  const [error, setError] = useState("")
  const [removing, setRemoving] = useState(false)
  const [expandedSkills, setExpandedSkills] = useState<string[]>([])
  const [skillDocs, setSkillDocs] = useState<Record<string, SkillDocState>>({})
  const docControllers = useRef<Map<string, AbortController>>(new Map())

  const isSingleConnection =
    install?.kind === "connection" && install.servers.length === 1
  const isSingleSkill =
    install?.kind === "local_skill" && install.skills.length === 1
  const singleConnection = isSingleConnection
    ? install.servers[0]?.connection
    : undefined

  /** 按需拉取技能 SKILL.md 正文，并去重缓存同一安装下的加载状态。 */
  const loadSkillDoc = (
    installId: string,
    skillName: string,
    force = false
  ) => {
    const cacheKey = `${installId}:${skillName}`
    setSkillDocs((prev) => {
      const existing = prev[cacheKey]
      if (
        !force &&
        (existing?.status === "ready" || existing?.status === "loading")
      ) {
        return prev
      }
      docControllers.current.get(cacheKey)?.abort()
      const controller = new AbortController()
      docControllers.current.set(cacheKey, controller)
      pluginApi
        .skillContent(controller.signal, installId, skillName)
        .then((res) => {
          docControllers.current.delete(cacheKey)
          setSkillDocs((current) => ({
            ...current,
            [cacheKey]: {
              status: "ready",
              body: res.body,
              resources: res.resources,
            },
          }))
        })
        .catch((cause: unknown) => {
          docControllers.current.delete(cacheKey)
          if (controller.signal.aborted) return
          setSkillDocs((current) => ({
            ...current,
            [cacheKey]: {
              status: "error",
              message:
                cause instanceof Error ? cause.message : "读取技能说明失败",
            },
          }))
        })
      return { ...prev, [cacheKey]: { status: "loading" } }
    })
  }

  // 打开抽屉或切换目标技能时，自动展开对应技能（单技能直接展示，多技能包优先展开指定技能或首项）并加载 SKILL.md。
  useEffect(() => {
    if (!install) {
      for (const controller of docControllers.current.values()) {
        controller.abort()
      }
      docControllers.current.clear()
      setExpandedSkills([])
      return
    }
    if (install.skills.length === 0) {
      setExpandedSkills([])
      return
    }
    const targetName =
      (focusSkill && install.skills.find((s) => s.name === focusSkill)?.name) ||
      install.skills[0].name
    setExpandedSkills([targetName])
    loadSkillDoc(install.id, targetName)
  }, [install?.id, focusSkill])

  /** 统一执行详情内的动作：成功后回写记录，失败时就地显示服务端原因。 */
  const run = async (
    work: (signal: AbortSignal) => Promise<PluginInstall>,
    done?: string
  ) => {
    setError("")
    const result = await action.run(work)
    if (!result) return
    if ("error" in result) {
      setError(result.error)
      return
    }
    onChange(result.data)
    if (done) toast.success(done)
  }

  const close = () => {
    action.cancel()
    setError("")
    onClose()
  }

  const handleExpandedSkillsChange = (values: string[]) => {
    setExpandedSkills(values)
    if (!install) return
    for (const skillName of values) {
      loadSkillDoc(install.id, skillName)
    }
  }

  const checkUpdate = async () => {
    if (!install) return
    setError("")
    const result = await action.run((signal) =>
      pluginApi.preview(signal, { installId: install.id })
    )
    if (!result) return
    if ("error" in result) setError(result.error)
    else onPreview(result.data)
  }

  const reload = async () => {
    if (!install) return
    setError("")
    const result = await action.run((signal) =>
      pluginApi.reload(signal, install)
    )
    if (!result) return
    if ("error" in result) {
      setError(result.error)
      return
    }
    setSkillDocs({})
    const nextInstall = result.data.install
    onChange(nextInstall)
    for (const name of expandedSkills) {
      loadSkillDoc(nextInstall.id, name, true)
    }
    toast.success(result.data.changed ? "已载入新内容" : "内容未变化")
  }

  const remove = async () => {
    if (!install) return
    const result = await action.run((signal) =>
      pluginApi.remove(signal, install)
    )
    setRemoving(false)
    if (!result) return
    if ("error" in result) {
      setError(result.error)
      return
    }
    toast.success("已卸载")
    onRemoved()
  }

  const headerBadge = (() => {
    if (!install) return null
    if (!install.enabled) return AVAILABILITY.disabled
    if (isSingleConnection) {
      const server = install.servers[0]
      if (server.status === "unsupported" || server.status === "blocked")
        return STATUS[server.status]
      if (
        server.connection?.auth === "bearer" &&
        !server.connection.hasCredential
      )
        return STATUS.needs_setup
      return (
        CONNECTION[server.connection?.status ?? "untested"] ??
        CONNECTION.untested
      )
    }
    if (isSingleSkill) {
      const skill = install.skills[0]
      if (skill.available) return STATUS.ready
      return STATUS[skill.status] ?? STATUS.unsupported
    }
    return AVAILABILITY[install.availability] ?? AVAILABILITY.disabled
  })()

  // 过滤与组件 reason 重复的诊断文案，并合并多条完全相同的诊断
  const shownReasons = new Set(
    install
      ? [
          ...install.skills.map((s) => s.reason).filter(Boolean),
          ...install.servers.map((s) => s.reason).filter(Boolean),
        ]
      : []
  )
  const extraDiagnostics = (() => {
    const grouped = new Map<string, { message: string; count: number }>()
    for (const d of install?.diagnostics ?? []) {
      if (shownReasons.has(d.message)) continue
      const existing = grouped.get(d.message)
      if (existing) existing.count += 1
      else grouped.set(d.message, { message: d.message, count: 1 })
    }
    return [...grouped.values()]
  })()

  const HeaderIcon =
    install?.kind === "local_skill"
      ? BookOpenIcon
      : install?.kind === "connection"
        ? DatabaseIcon
        : PackageIcon

  const hasPackageServers =
    !isSingleConnection && (install?.servers.length ?? 0) > 0
  const hasPackageSkills = !isSingleSkill && (install?.skills.length ?? 0) > 0

  return (
    <>
      <FloatingSheet
        open={install !== null}
        onOpenChange={(open) => !open && close()}
        aria-describedby={undefined}
      >
        {install && headerBadge && (
          <>
            {/* 统一顶部头部：图标、标题、状态与精简来源元数据 */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40">
                  <HeaderIcon
                    aria-hidden="true"
                    className="size-4 text-muted-foreground"
                  />
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <SheetTitle className="break-words">
                      {install.title}
                    </SheetTitle>
                    <Badge variant={headerBadge.tone}>
                      {headerBadge.label}
                    </Badge>
                  </div>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {formatHeaderMeta(install)}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <Switch
                  size="sm"
                  aria-label={`启用${install.title}`}
                  checked={install.enabled}
                  disabled={action.pending}
                  onCheckedChange={(enabled) =>
                    void run((signal) =>
                      pluginApi.configure(signal, install, { enabled })
                    )
                  }
                />
                <span aria-hidden="true" className="h-4 w-px bg-border" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="关闭插件详情"
                  onClick={close}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </div>
            </div>

            {/* 统一主体滚动区：与模型服务商抽屉保持同一套扁平分节和间距 */}
            <ScrollArea className="min-h-0 flex-1" aria-label="插件详情">
              <div className="flex min-w-0 flex-col gap-6 px-5 py-5 text-sm">
                {install.description && (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {install.description}
                  </p>
                )}

                {/* 单 MCP 连接：连接配置 + 工具授权分节 */}
                {isSingleConnection && install.servers[0] && (
                  <>
                    {install.servers[0].reason && (
                      <Alert variant="warning">
                        <AlertDescription>
                          {install.servers[0].reason}
                        </AlertDescription>
                      </Alert>
                    )}
                    {singleConnection && (
                      <ConnectionPanel
                        connection={singleConnection}
                        editableUrl
                        showStatusBadge={false}
                        showDisconnect={false}
                        pending={action.pending}
                        run={run}
                      />
                    )}
                  </>
                )}

                {/* 单本地技能：直接渲染 Markdown 技能说明，不再折叠隐藏 */}
                {isSingleSkill && install.skills[0] && (
                  <>
                    {install.skills[0].reason && (
                      <Alert variant="warning">
                        <AlertDescription>
                          {install.skills[0].reason}
                        </AlertDescription>
                      </Alert>
                    )}
                    <section
                      aria-label="技能说明"
                      className="flex min-w-0 flex-col gap-3"
                    >
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-medium">技能说明</h3>
                        <Badge variant="outline" className="font-mono">
                          SKILL.md
                        </Badge>
                      </div>
                      <SkillDocBody
                        doc={
                          skillDocs[`${install.id}:${install.skills[0].name}`]
                        }
                        onRetry={() =>
                          loadSkillDoc(install.id, install.skills[0].name, true)
                        }
                      />
                    </section>
                  </>
                )}

                {/* 插件包：技能分节，使用标准 Accordion 且打开即展开目标/首项 */}
                {hasPackageSkills && (
                  <section
                    aria-label="技能"
                    className="flex min-w-0 flex-col gap-3"
                  >
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-medium">技能</h3>
                      <Badge variant="outline" className="tabular-nums">
                        {install.skills.length}
                      </Badge>
                    </div>
                    <Accordion
                      multiple
                      value={expandedSkills}
                      onValueChange={(values) =>
                        handleExpandedSkillsChange(values as string[])
                      }
                    >
                      {install.skills.map((skill) => {
                        const status =
                          STATUS[skill.status] ?? STATUS.unsupported
                        const cacheKey = `${install.id}:${skill.name}`
                        const doc = skillDocs[cacheKey]
                        const canToggle =
                          skill.status === "ready" ||
                          skill.status === "needs_setup"
                        return (
                          <AccordionItem key={skill.key} value={skill.name}>
                            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                              <AccordionTrigger className="min-w-0 items-center gap-2">
                                <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="truncate font-medium text-foreground">
                                      {skill.name}
                                    </span>
                                    <Badge variant={status.tone}>
                                      {status.label}
                                    </Badge>
                                  </div>
                                  {(skill.reason || skill.description) && (
                                    <span className="line-clamp-1 text-xs font-normal text-muted-foreground">
                                      {skill.reason || skill.description}
                                    </span>
                                  )}
                                </div>
                              </AccordionTrigger>
                              {canToggle && (
                                <Switch
                                  size="sm"
                                  className="shrink-0"
                                  aria-label={`启用技能${skill.name}`}
                                  checked={skill.enabled}
                                  disabled={action.pending}
                                  onCheckedChange={(enabled) =>
                                    void run((signal) =>
                                      pluginApi.configure(signal, install, {
                                        components: { [skill.key]: enabled },
                                      })
                                    )
                                  }
                                />
                              )}
                            </div>
                            <AccordionContent>
                              <div className="pt-1 pb-2">
                                <SkillDocBody
                                  doc={doc}
                                  onRetry={() =>
                                    loadSkillDoc(install.id, skill.name, true)
                                  }
                                />
                              </div>
                            </AccordionContent>
                          </AccordionItem>
                        )
                      })}
                    </Accordion>
                  </section>
                )}

                {hasPackageSkills && hasPackageServers && <Separator />}

                {/* 插件包：MCP 服务分节 */}
                {hasPackageServers &&
                  install.servers.map((server, index) => (
                    <section
                      key={server.key}
                      aria-label={`MCP ${server.name}`}
                      className="flex min-w-0 flex-col gap-4"
                    >
                      {index > 0 && <Separator />}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <DatabaseIcon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          <h3 className="min-w-0 truncate text-sm font-medium">
                            {server.name}
                          </h3>
                        </div>
                        <Switch
                          size="sm"
                          aria-label={`启用 MCP ${server.name}`}
                          checked={server.enabled}
                          disabled={
                            action.pending || server.status === "unsupported"
                          }
                          onCheckedChange={(enabled) =>
                            void run((signal) =>
                              pluginApi.configure(signal, install, {
                                components: { [server.key]: enabled },
                              })
                            )
                          }
                        />
                      </div>
                      {server.reason && (
                        <Alert variant="warning">
                          <AlertDescription>{server.reason}</AlertDescription>
                        </Alert>
                      )}
                      {server.connection && (
                        <ConnectionPanel
                          connection={server.connection}
                          editableUrl={false}
                          showStatusBadge
                          showDisconnect
                          pending={action.pending}
                          run={run}
                        />
                      )}
                    </section>
                  ))}

                {extraDiagnostics.length > 0 && (
                  <Alert variant="warning">
                    <AlertDescription>
                      <ul className="flex flex-col gap-1 text-xs">
                        {extraDiagnostics.map((d) => (
                          <li key={d.message}>
                            {d.message}
                            {d.count > 1 && (
                              <span className="ml-1.5 text-muted-foreground tabular-nums">
                                （{d.count} 项）
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                )}

                {error && (
                  <Alert variant="destructive" role="alert">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
              </div>
            </ScrollArea>

            {/* 统一底部操作栏 */}
            <FloatingSheetFooter>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={action.pending}
                onClick={() => setRemoving(true)}
              >
                <Trash2Icon aria-hidden="true" />
                卸载
              </Button>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {action.pending && <Spinner aria-label="正在处理" />}
                {singleConnection &&
                  (singleConnection.hasCredential ||
                    singleConnection.tools.length > 0) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={action.pending}
                      onClick={() =>
                        void run(
                          (signal) =>
                            pluginApi.disconnect(signal, singleConnection),
                          "已断开连接"
                        )
                      }
                    >
                      <UnplugIcon aria-hidden="true" />
                      断开并清除授权
                    </Button>
                  )}
                {install.previousRelease && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={action.pending}
                    onClick={() =>
                      void run(
                        (signal) => pluginApi.rollback(signal, install),
                        "已切换版本"
                      )
                    }
                  >
                    <RotateCcwIcon aria-hidden="true" />
                    回滚到 {install.previousRelease}
                  </Button>
                )}
                {install.kind === "local_skill" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={action.pending}
                    onClick={() => void reload()}
                  >
                    <RefreshCwIcon aria-hidden="true" />
                    重新载入
                  </Button>
                )}
                {install.kind === "package" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={action.pending}
                    onClick={() => void checkUpdate()}
                  >
                    <RefreshCwIcon aria-hidden="true" />
                    检查更新
                  </Button>
                )}
              </div>
            </FloatingSheetFooter>
          </>
        )}
      </FloatingSheet>

      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>卸载 {install?.title}？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除已安装的文件、连接凭据和工具授权。本地技能目录会保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={action.pending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={action.pending}
              onClick={() => void remove()}
            >
              卸载
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** 使用 Streamdown 富文本渲染 SKILL.md 正文，并展示加载骨架、重试与附带资源。 */
function SkillDocBody({
  doc,
  onRetry,
}: {
  doc?: SkillDocState
  onRetry: () => void
}) {
  if (!doc || doc.status === "loading") {
    return (
      <div
        role="status"
        aria-label="正在加载技能说明"
        className="flex flex-col gap-2.5"
      >
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-5/6" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    )
  }
  if (doc.status === "error") {
    return (
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-destructive">{doc.message}</p>
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          重试
        </Button>
      </div>
    )
  }
  const content = doc.body.trim()
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {content ? (
        <MessageResponse
          mode="static"
          className={cn(
            markdownStyles.markdown,
            "min-w-0 text-sm leading-relaxed text-foreground/90"
          )}
          plugins={SKILL_MARKDOWN_PLUGINS}
          controls={SKILL_MARKDOWN_CONTROLS}
        >
          {content}
        </MessageResponse>
      ) : (
        <p className="text-xs text-muted-foreground">暂无说明正文</p>
      )}
      {doc.resources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-3">
          <span className="text-xs text-muted-foreground">附带资源</span>
          {doc.resources.map((res) => (
            <Badge key={res} variant="outline" className="font-mono">
              {res}
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}

/** MCP 连接配置与工具授权：与模型服务商表单及模型列表保持一致的 InputGroup + Accordion 布局。 */
function ConnectionPanel({
  connection,
  editableUrl,
  showStatusBadge,
  showDisconnect,
  pending,
  run,
}: {
  connection: PluginConnection
  editableUrl: boolean
  showStatusBadge: boolean
  showDisconnect: boolean
  pending: boolean
  run: (
    work: (signal: AbortSignal) => Promise<PluginInstall>,
    done?: string
  ) => Promise<void>
}) {
  const id = useId()
  const [token, setToken] = useState("")
  const [showToken, setShowToken] = useState(false)
  const [url, setUrl] = useState(connection.url)
  const status = CONNECTION[connection.status] ?? CONNECTION.untested
  const bearer = connection.auth === "bearer"
  const urlChanged = editableUrl && url.trim() !== connection.url
  const grantedCount = connection.tools.filter((t) => t.grant).length
  const canSave = Boolean(token.trim() || urlChanged)

  // 切换不同连接时同步表单草稿
  useEffect(() => {
    setUrl(connection.url)
    setToken("")
    setShowToken(false)
  }, [connection.id, connection.url])

  /** 保存地址或令牌；提交后立即清空输入框中的令牌。 */
  const save = () => {
    const value = token.trim()
    setToken("")
    void run(
      (signal) =>
        pluginApi.configureConnection(
          signal,
          connection,
          value ? { action: "set", value } : { action: "keep" },
          urlChanged ? url.trim() : undefined
        ),
      "已保存连接"
    )
  }

  const setGrant = (tool: string, value: PluginGrant) =>
    void run((signal) => pluginApi.grant(signal, connection, { [tool]: value }))

  /** 一键批量设置当前连接下所有工具的授权策略。 */
  const setAllGrants = (grant: PluginGrant, doneLabel: string) => {
    const updates: Record<string, PluginGrant> = {}
    for (const tool of connection.tools) updates[tool.name] = grant
    void run(
      (signal) => pluginApi.grant(signal, connection, updates),
      doneLabel
    )
  }

  const testButton = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending || (bearer && !connection.hasCredential)}
      onClick={() =>
        void run(
          (signal) => pluginApi.testConnection(signal, connection),
          "连接测试完成"
        )
      }
    >
      <ActivityIcon aria-hidden="true" />
      测试连接
    </Button>
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-label="连接配置" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium">连接配置</h3>
            {showStatusBadge && (
              <Badge variant={status.tone}>{status.label}</Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!editableUrl && testButton}
            {showDisconnect &&
              (connection.hasCredential || connection.tools.length > 0) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    void run(
                      (signal) => pluginApi.disconnect(signal, connection),
                      "已断开连接"
                    )
                  }
                >
                  <UnplugIcon aria-hidden="true" />
                  断开
                </Button>
              )}
          </div>
        </div>

        <FieldGroup className="gap-4">
          {editableUrl ? (
            <Field>
              <FieldLabel htmlFor={`${id}-url`}>服务地址</FieldLabel>
              <div className="flex min-w-0 items-center gap-2">
                <InputGroup className="min-w-0 flex-1">
                  <InputGroupAddon>
                    <LinkIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    id={`${id}-url`}
                    type="url"
                    value={url}
                    maxLength={2000}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                </InputGroup>
                {canSave && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={save}
                  >
                    <SaveIcon aria-hidden="true" />
                    保存
                  </Button>
                )}
                {testButton}
              </div>
            </Field>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <LinkIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="font-mono break-all">{connection.url}</span>
            </div>
          )}

          {bearer && (
            <Field>
              <FieldLabel htmlFor={`${id}-token`}>访问令牌</FieldLabel>
              <div className="flex min-w-0 items-center gap-2">
                <InputGroup className="min-w-0 flex-1">
                  <InputGroupAddon>
                    <KeyRoundIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    id={`${id}-token`}
                    type={showToken ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder={
                      connection.hasCredential
                        ? "已保存，留空保留现有令牌"
                        : "输入访问令牌"
                    }
                    value={token}
                    maxLength={8192}
                    onChange={(event) => setToken(event.target.value)}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={showToken ? "隐藏令牌" : "显示令牌"}
                      aria-pressed={showToken}
                      onClick={() => setShowToken((visible) => !visible)}
                    >
                      {showToken ? (
                        <EyeOffIcon aria-hidden="true" />
                      ) : (
                        <EyeIcon aria-hidden="true" />
                      )}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                {!editableUrl && canSave && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={save}
                  >
                    <SaveIcon aria-hidden="true" />
                    保存
                  </Button>
                )}
              </div>
            </Field>
          )}
        </FieldGroup>

        {connection.lastError && (
          <Alert variant="destructive">
            <AlertDescription>{connection.lastError}</AlertDescription>
          </Alert>
        )}
      </section>

      {connection.tools.length > 0 && (
        <>
          <Separator />
          <section
            aria-label="工具授权"
            className="flex min-w-0 flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-medium">工具授权</h3>
                <Badge variant="outline" className="tabular-nums">
                  {grantedCount} / {connection.tools.length}
                </Badge>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                    />
                  }
                >
                  批量设置
                  <ChevronDownIcon aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={() => setAllGrants("read", "已全部设为直接调用")}
                  >
                    全部允许（直接调用）
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      setAllGrants("sensitive", "已全部设为每次确认")
                    }
                  >
                    全部每次确认
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setAllGrants("", "已全部设为不允许")}
                  >
                    全部禁止
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <Accordion>
              {connection.tools.map((tool) => {
                const currentGrant: PluginGrant = tool.grant || ""
                const grantExplain =
                  currentGrant === "read"
                    ? "允许 Agent 直接调用"
                    : currentGrant === "sensitive"
                      ? "每次调用前需向你确认"
                      : "已禁止，不会暴露给 Agent"
                return (
                  <AccordionItem key={tool.name} value={tool.name}>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                      <AccordionTrigger className="min-w-0 items-center gap-2">
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-medium text-foreground">
                              {tool.title || tool.name}
                            </span>
                            {tool.readOnlyHint && (
                              <Badge variant="outline">只读</Badge>
                            )}
                            {tool.changed && (
                              <Badge variant="warning-light">已变化</Badge>
                            )}
                          </div>
                          <span className="line-clamp-1 text-xs font-normal text-muted-foreground">
                            {tool.description || tool.name}
                          </span>
                        </div>
                      </AccordionTrigger>

                      <Select
                        items={GRANT_OPTIONS}
                        value={(currentGrant || "none") as GrantOptionValue}
                        disabled={pending}
                        onValueChange={(value) => {
                          if (!value) return
                          const next: PluginGrant =
                            value === "none" ? "" : (value as PluginGrant)
                          if (next !== currentGrant) setGrant(tool.name, next)
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label={`${tool.title || tool.name}授权策略`}
                          className="w-26 shrink-0"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent
                          side="bottom"
                          align="end"
                          alignItemWithTrigger={false}
                        >
                          <SelectGroup>
                            {GRANT_OPTIONS.map((option) => (
                              <SelectItem
                                key={option.value}
                                value={option.value}
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </div>

                    <AccordionContent>
                      <div className="flex flex-col gap-2.5 pt-1 pb-2 text-xs">
                        {tool.description && (
                          <p className="leading-relaxed text-foreground/90">
                            {tool.description}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
                          <span>
                            标识：
                            <code className="font-mono text-foreground/85">
                              {tool.name}
                            </code>
                          </span>
                          <span>
                            属性：
                            {tool.readOnlyHint
                              ? "只读工具"
                              : "可能执行写入或状态变更"}
                          </span>
                          <span>策略：{grantExplain}</span>
                        </div>
                        {tool.changed && (
                          <p className="text-xs text-muted-foreground">
                            该工具的定义在最近一次连接测试后发生变化，请确认描述后再授权。
                          </p>
                        )}
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                )
              })}
            </Accordion>
          </section>
        </>
      )}
    </div>
  )
}
