import { useState, type ReactNode } from "react"
import {
  AlertCircleIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  FolderTreeIcon,
  GlobeIcon,
  HardDriveIcon,
  LockIcon,
  LockOpenIcon,
  MailIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import {
  loadAssets,
  saveAssetConnection,
  useAssets,
} from "@/features/assets/model/store"
import { MailProviderIcon } from "@/features/mail/components/mail-provider-icon"
import { saveMailAccount } from "@/features/mail/model/store"
import { formatDateTime } from "@/lib/format-date-time"
import { cn } from "@/lib/utils"
import {
  type ConnectionStatus,
  type MailAccount,
  type StorageConnection,
} from "../model/model"
import { refreshConnection, useWorkbench } from "../model/store"
import { EmptyState, StatusBadge } from "./components"
import { RecordHint, RecordsGrid, type RecordColumn } from "./records-grid"
import {
  detectStorageProvider,
  STORAGE_ADDRESSING_STYLE,
} from "./storage-provider"

type ConnectionRow = {
  id: string
  name: string
  source: string
  bucket?: string
  provider: string
  status: ConnectionStatus
  lastSync: string | null
  error: string | null
  syncing?: boolean
}

const STATUS_FILTER = {
  ALL: "all",
  CONNECTED: "connected",
  PAUSED: "paused",
  ERROR: "error",
} as const
type StatusFilter = (typeof STATUS_FILTER)[keyof typeof STATUS_FILTER]

const STATUS_FILTER_OPTIONS = [
  { value: STATUS_FILTER.ALL, label: "全部" },
  { value: STATUS_FILTER.CONNECTED, label: "正常" },
  { value: STATUS_FILTER.PAUSED, label: "已暂停" },
  { value: STATUS_FILTER.ERROR, label: "异常" },
] as const

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const CARD_REVEAL = { duration: 0.2, ease: REVEAL_EASE }
const ICON_SWAP = { duration: 0.15, ease: REVEAL_EASE }
const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

/** 单个存储连接卡片：展示官方品牌图标、状态、Endpoint 复制及一键同步/启停/编辑操作。 */
function StorageConnectionCard({
  connection,
  busy,
  syncing,
  onEdit,
  onRefresh,
  onToggle,
  onToggleLock,
}: {
  connection: StorageConnection
  busy: boolean
  syncing: boolean
  onEdit: () => void
  onRefresh: () => void
  onToggle: () => void
  onToggleLock?: () => void
}) {
  const [copied, setCopied] = useState(false)
  const provider = detectStorageProvider(connection.endpoint)
  const BrandIcon = provider?.icon ?? null
  const isPaused = connection.status === "paused"
  const isError = connection.status === "error"

  const copyEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(connection.endpoint)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      toast.error("复制地址失败")
    }
  }

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={CARD_REVEAL}
      className={cn(
        "group relative flex min-w-0 flex-col justify-between gap-3.5 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/25 hover:bg-muted/20",
        isError
          ? "border-destructive/35 bg-destructive/[0.02]"
          : isPaused
            ? "border-border/80 opacity-85"
            : "border-border"
      )}
    >
      {/* 顶部：品牌图标 + 名称 + 实时状态 */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <IconTile variant="outline" size="default" aria-hidden="true">
            {BrandIcon ? (
              <BrandIcon className="size-5" />
            ) : (
              <HardDriveIcon className="size-4 text-muted-foreground" />
            )}
          </IconTile>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span
              className="truncate text-sm font-semibold text-foreground"
              title={connection.name}
            >
              {connection.name}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {provider?.label ?? "S3 兼容存储"}
              {connection.region ? ` · ${connection.region}` : ""}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {connection.locked && (
            <Badge variant="warning-light" className="gap-1">
              <LockIcon className="size-3" aria-hidden="true" />
              <span>已加锁</span>
            </Badge>
          )}
          <StatusBadge status={connection.status} />
        </div>
      </div>

      {/* 中部：Bucket / 前缀 / 寻址标签 + 可复制 Endpoint */}
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="gap-1 font-mono font-normal">
            <HardDriveIcon
              className="size-3 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="max-w-36 truncate">{connection.bucket}</span>
          </Badge>
          {connection.prefix && (
            <Badge variant="secondary" className="gap-1 font-mono font-normal">
              <FolderTreeIcon
                className="size-3 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="max-w-28 truncate">{connection.prefix}</span>
            </Badge>
          )}
          <Badge
            variant="secondary"
            className="gap-1 font-normal text-muted-foreground"
          >
            <GlobeIcon className="size-3" aria-hidden="true" />
            <span>
              {connection.addressingStyle === STORAGE_ADDRESSING_STYLE.VIRTUAL
                ? "虚拟主机"
                : "路径寻址"}
            </span>
          </Badge>
        </div>

        <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-muted/45 px-2.5 py-1.5 text-xs">
          <span
            className="min-w-0 flex-1 truncate font-mono text-muted-foreground"
            title={connection.endpoint}
          >
            {connection.endpoint}
          </span>
          <button
            type="button"
            aria-label={`复制地址：${connection.name}`}
            onClick={() => void copyEndpoint()}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <AnimatePresence mode="wait" initial={false}>
              {copied ? (
                <motion.span
                  key="copied"
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={ICON_SWAP}
                  className="inline-flex"
                >
                  <CheckIcon
                    className="size-3 text-foreground"
                    aria-hidden="true"
                  />
                </motion.span>
              ) : (
                <motion.span
                  key="copy"
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={ICON_SWAP}
                  className="inline-flex"
                >
                  <CopyIcon className="size-3" aria-hidden="true" />
                </motion.span>
              )}
            </AnimatePresence>
          </button>
        </div>

        {connection.error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-2.5 py-2 text-xs text-destructive"
          >
            <AlertCircleIcon
              className="mt-0.5 size-3.5 shrink-0"
              aria-hidden="true"
            />
            <span className="line-clamp-2 min-w-0 flex-1">
              {connection.error}
            </span>
          </div>
        )}
      </div>

      {/* 底部：最近更新时间 + 直观快捷操作 */}
      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
        <span className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground tabular-nums">
          <ClockIcon className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {formatDateTime(connection.lastSync)}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {onToggleLock && (
            <Button
              type="button"
              size="xs"
              variant={connection.locked ? "secondary" : "ghost"}
              disabled={busy}
              onClick={onToggleLock}
              aria-label={
                connection.locked
                  ? `解除存储锁：${connection.name}`
                  : `加锁存储：${connection.name}`
              }
            >
              {connection.locked ? (
                <LockIcon className="size-3" aria-hidden="true" />
              ) : (
                <LockOpenIcon className="size-3" aria-hidden="true" />
              )}
              <span>{connection.locked ? "解锁" : "加锁"}</span>
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy || syncing || isPaused}
            onClick={onRefresh}
            aria-label={
              isError
                ? `重试连接：${connection.name}`
                : `同步连接：${connection.name}`
            }
          >
            <RefreshCwIcon
              className={cn("size-3", syncing && "animate-spin")}
              aria-hidden="true"
            />
            <span>{isError ? "重试" : "同步"}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={onToggle}
            aria-label={
              isPaused
                ? `恢复连接：${connection.name}`
                : `暂停连接：${connection.name}`
            }
          >
            {isPaused ? (
              <PlayIcon className="size-3" aria-hidden="true" />
            ) : (
              <PauseIcon className="size-3" aria-hidden="true" />
            )}
            <span>{isPaused ? "恢复" : "暂停"}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={onEdit}
            aria-label={`编辑连接：${connection.name}`}
          >
            <PencilIcon className="size-3" aria-hidden="true" />
            <span>管理</span>
          </Button>
        </div>
      </div>
    </motion.div>
  )
}

/** 连接管理：存储连接采用带官方品牌图标的交互式卡片网格，邮箱账号保留表格视图。 */
export function ConnectionsTable({
  kind,
  onEdit,
  onAdd,
  onToggleLock,
}: {
  kind: "mail" | "storage"
  onEdit: (source: MailAccount | StorageConnection) => void
  onAdd: () => void
  onToggleLock?: (connection: StorageConnection, locked: boolean) => void
}) {
  const { data, busyIds } = useWorkbench()
  const assetState = useAssets()
  const loadingFailed = kind === "storage" && assetState.status === "error"
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(
    STATUS_FILTER.ALL
  )

  const toggle = (id: string) => {
    if (kind === "mail") {
      const account = data.accounts.find((item) => item.id === id)
      if (account)
        void saveMailAccount(
          {
            name: account.name,
            enabled: !account.enabled,
            version: account.version,
          },
          id
        )
      return
    }
    const connection = data.connections.find((record) => record.id === id)
    if (connection)
      void saveAssetConnection(
        {
          name: connection.name,
          endpoint: connection.endpoint,
          bucket: connection.bucket,
          region: connection.region ?? "",
          prefix: connection.prefix ?? "workbench",
          enabled: connection.status === "paused",
          accessKey: "",
          secretKey: "",
          version: connection.version,
        },
        id
      ).catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : "更新连接失败")
      )
  }

  if (kind === "storage") {
    const query = search.trim().toLowerCase()
    const filtered = data.connections.filter((item) => {
      if (statusFilter !== STATUS_FILTER.ALL && item.status !== statusFilter) {
        return false
      }
      if (!query) return true
      const providerLabel = detectStorageProvider(item.endpoint)?.label ?? ""
      return `${item.name} ${item.endpoint} ${item.bucket} ${item.region ?? ""} ${providerLabel}`
        .toLowerCase()
        .includes(query)
    })

    const isFiltered = Boolean(query) || statusFilter !== STATUS_FILTER.ALL
    const connectedCount = data.connections.filter(
      (item) => item.status === "connected"
    ).length
    const errorCount = data.connections.filter(
      (item) => item.status === "error"
    ).length

    return (
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <CardHeader className="flex flex-col gap-3 border-b sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2.5">
            <HardDriveIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <CardTitle className="truncate">存储连接</CardTitle>
            {data.connections.length > 0 && (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                共 {data.connections.length} 个 · {connectedCount} 正常
                {errorCount > 0 ? ` · ${errorCount} 异常` : ""}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 状态快速筛选胶囊 */}
            {data.connections.length > 0 && (
              <div
                role="radiogroup"
                aria-label="按连接状态筛选"
                className="flex items-center rounded-lg bg-muted/75 p-0.5"
              >
                {STATUS_FILTER_OPTIONS.map(({ value, label }) => {
                  const active = statusFilter === value
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setStatusFilter(value)}
                      className={cn(
                        "relative rounded-md px-2.5 py-1 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "font-medium text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="storage-conn-status-pill"
                          transition={PILL_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-2xs ring-1 ring-border/60"
                        />
                      )}
                      <span className="relative z-10">{label}</span>
                    </button>
                  )
                })}
              </div>
            )}

            <InputGroup className="w-full sm:w-56">
              <InputGroupAddon align="inline-start">
                <SearchIcon className="size-3.5" aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="搜索存储连接"
                placeholder="搜索名称、地址或桶…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {search && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label="清除搜索"
                    onClick={() => setSearch("")}
                  >
                    <XIcon className="size-3" aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
          </div>
        </CardHeader>

        <CardContent className="flex min-h-0 flex-1 flex-col pt-3">
          {assetState.status === "loading" ? (
            <div
              role="status"
              aria-label="正在加载存储连接"
              className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"
            >
              <Skeleton className="h-44 w-full rounded-xl" />
              <Skeleton className="h-44 w-full rounded-xl" />
              <Skeleton className="h-44 w-full rounded-xl" />
            </div>
          ) : loadingFailed ? (
            <div className="flex flex-1 items-center justify-center py-12">
              <EmptyState
                title="存储连接读取失败"
                action="重试"
                onAction={() => void loadAssets()}
              />
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-12">
              <EmptyState
                icon={HardDriveIcon}
                title={isFiltered ? "没有匹配的存储连接" : "暂时没有配置存储"}
                action={isFiltered ? "清除筛选" : "配置存储"}
                onAction={
                  isFiltered
                    ? () => {
                        setSearch("")
                        setStatusFilter(STATUS_FILTER.ALL)
                      }
                    : onAdd
                }
              />
            </div>
          ) : (
            <ScrollArea className="min-h-0 flex-1">
              <div className="grid grid-cols-1 gap-3 pt-1 pb-2 md:grid-cols-2 xl:grid-cols-3">
                <AnimatePresence initial={false}>
                  {filtered.map((connection) => (
                    <StorageConnectionCard
                      key={connection.id}
                      connection={connection}
                      busy={busyIds.includes(connection.id)}
                      syncing={busyIds.includes(`sync:${connection.id}`)}
                      onEdit={() => onEdit(connection)}
                      onRefresh={() => {
                        void refreshConnection("storage", connection.id)
                      }}
                      onToggle={() => toggle(connection.id)}
                      onToggleLock={
                        onToggleLock
                          ? () => onToggleLock(connection, !connection.locked)
                          : undefined
                      }
                    />
                  ))}
                </AnimatePresence>

                {!isFiltered && (
                  <button
                    type="button"
                    onClick={onAdd}
                    className="group flex min-h-44 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 p-4 text-muted-foreground transition-[color,background-color,border-color,scale] outline-none hover:border-foreground/30 hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] motion-reduce:transition-none"
                  >
                    <span className="inline-flex size-9 items-center justify-center rounded-full border border-border bg-background transition-colors group-hover:border-foreground/25">
                      <PlusIcon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="text-sm font-medium">添加存储连接</span>
                    <span className="text-xs text-muted-foreground">
                      支持 MinIO、Cloudflare R2、AWS S3、阿里云 OSS
                    </span>
                  </button>
                )}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    )
  }

  const rows: ConnectionRow[] = data.accounts.map((record) => ({
    ...record,
    source: record.email,
  }))
  const records = rows.filter((record) =>
    `${record.name} ${record.source}`
      .toLowerCase()
      .includes(search.toLowerCase())
  )

  const columns: RecordColumn<ConnectionRow>[] = [
    {
      accessorKey: "name",
      header: "邮箱名称",
      enableSorting: true,
      size: 160,
      cell: ({ row }) => (
        <span
          className="block truncate text-sm font-normal"
          title={row.original.name}
        >
          {row.original.name}
        </span>
      ),
    },
    {
      accessorKey: "provider",
      header: "服务",
      size: 120,
      cell: ({ row }) => (
        <span className="flex items-center gap-2">
          {(row.original.provider === "QQ" ||
            row.original.provider === "Gmail") && (
            <MailProviderIcon provider={row.original.provider} />
          )}
          {row.original.provider}
        </span>
      ),
    },
    {
      accessorKey: "source",
      header: "邮箱地址",
      size: 240,
      meta: { fillWidth: true },
      cell: ({ row }) => (
        <span
          className="block truncate text-sm text-muted-foreground"
          title={row.original.source}
        >
          {row.original.source}
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: "状态",
      size: 120,
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <StatusBadge status={row.original.status} />
          {row.original.error && (
            <RecordHint label={`查看连接错误：${row.original.name}`}>
              {row.original.error}
            </RecordHint>
          )}
        </div>
      ),
    },
    {
      accessorKey: "lastSync",
      header: "最近更新",
      enableSorting: true,
      dataType: "datetime",
    },
    {
      id: "actions",
      header: "操作",
      size: 80,
      meta: { align: "center" },
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`连接操作：${row.original.name}`}
              />
            }
          >
            <MoreHorizontalIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => {
                const source = data.accounts.find(
                  (record) => record.id === row.original.id
                )
                if (source) onEdit(source)
              }}
            >
              <PencilIcon aria-hidden="true" />
              编辑连接
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={
                busyIds.includes(row.original.id) ||
                busyIds.includes(`sync:${row.original.id}`) ||
                row.original.syncing ||
                row.original.status === "paused"
              }
              onClick={() => {
                void refreshConnection(kind, row.original.id)
              }}
            >
              <RefreshCwIcon aria-hidden="true" />
              {row.original.status === "error" ? "重试连接" : "同步连接"}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busyIds.includes(row.original.id)}
              onClick={() => toggle(row.original.id)}
            >
              {row.original.status === "paused" ? (
                <PlayIcon aria-hidden="true" />
              ) : (
                <PauseIcon aria-hidden="true" />
              )}
              {row.original.status === "paused" ? "恢复连接" : "暂停连接"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  const icon: ReactNode = <MailIcon className="size-4" aria-hidden="true" />
  return (
    <RecordsGrid
      fillHeight
      title="邮箱账号"
      icon={icon}
      records={records}
      columns={columns}
      toolbar={
        <Input
          aria-label="搜索连接"
          placeholder="搜索名称或地址…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-full sm:w-56"
        />
      }
      empty={
        <EmptyState
          title={rows.length ? "没有匹配的连接" : "还没有配置连接"}
          action={rows.length ? "清除搜索" : "添加连接"}
          onAction={rows.length ? () => setSearch("") : onAdd}
        />
      }
    />
  )
}
