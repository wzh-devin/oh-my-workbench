import { useRecordSelection } from "@workbench/ui/use-record-selection"
import { useViewMotion } from "@workbench/ui/use-view-motion"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react"
import { ContextMenu } from "@base-ui/react/context-menu"
import { activateResource } from "@/lib/requests/invalidation"
import { toast } from "sonner"
import { Link, useSearchParams } from "react-router"
import { cn } from "cn"
import {
  ArrowDownAZIcon,
  ArrowLeftIcon,
  CopyIcon,
  DownloadIcon,
  FolderIcon,
  FolderInputIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  Grid2X2Icon,
  ListIcon,
  LockIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  StarIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react"
import type { CellContext, SortingState } from "@tanstack/react-table"
import { RuleFilters } from "@workbench/rules-react"
import { useRuleQuery } from "@workbench/rules-react/editor"
import { createFilterQuery } from "@workbench/rules-react/query"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { formatDateTime } from "@/lib/format-date-time"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ConnectionsTable } from "@/features/workbench/components/connections-table"
import {
  EmptyState,
  WorkbenchScreen,
} from "@/features/workbench/components/components"
import { ConnectionDialog } from "@/features/workbench/components/dialogs"
import {
  formatSize,
  type Asset,
  type StorageConnection,
} from "@/features/workbench/model/model"
import { UnlockDialog } from "@/features/settings/components/unlock-dialog"

import {
  RecordsGrid,
  type RecordColumn,
} from "@/features/workbench/components/records-grid"
import {
  downloadAsset,
  refreshConnection,
  useWorkbench,
} from "@/features/workbench/model/store"
import {
  assetEntries,
  assetHref,
  assetKind,
  folderTrail,
  isEntryLocked,
  trashedEntryIds,
  type AssetEntry,
} from "../model/asset-rules"
import {
  lockConnection,
  lockEntry,
  relockAssets,
  unlockAssets,
  recordOpened,
  starEntries,
  retryAssetThumbnail,
} from "../model/store"
import { useAssetOperations } from "../hooks/use-asset-operations"
import { droppedFiles } from "../model/file-drop"
import { enqueueAssetFiles } from "../model/upload-enqueue"
import type { DataGridFeatures } from "@/components/reui/data-grid/data-grid"
import { fileNameParts } from "../model/file-name"
import {
  InlineNewFolder,
  InlineRename,
  type FolderDraft,
  type RenameDraft,
} from "./inline-rename"
import { AssetActions } from "./asset-actions"
import { AssetThumbnail } from "./asset-thumbnail"
import {
  AssetActionDialog,
  AssetDeleteDialog,
  AssetDetails,
  type AssetAction,
} from "./asset-dialogs"
import { LocationMenu, type LocationRenderer } from "./location-menu"
import { AssetNavigation } from "./asset-navigation"
import { AssetPreview } from "./preview/asset-preview"
import { UploadDialog } from "./upload/upload-dialog"
import { UploadTransfers } from "./upload/upload-transfers"
import { Skeleton } from "@/components/ui/skeleton"
import {
  useAssets,
  loadAssets,
  rememberEntries,
  deleteAssetView,
} from "../model/store"
import { useAssetQuery } from "../hooks/use-asset-query"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { ViewModeSwitch } from "@workbench/ui/view-mode-switch"
import { assetRuleFields, assetQueryToRule } from "../model/view-rules"
import { AssetViewDialog } from "./view-dialog"
import { assetApi } from "../api/api"
import { ASSET_LAYOUT, type AssetLayout, type AssetView } from "../model/model"
import { DeleteConfirm } from "@/features/workbench/components/dialogs"

export { assetKind } from "../model/asset-rules"
const VIEW_NAMES: Record<string, string> = {
  files: "全部文件",
  recent: "最近访问",
  starred: "收藏",
  trash: "回收站",
  connections: "存储连接",
}

// 下拉排序与表头共享同一个排序状态，切换布局不改变查询顺序。
// 列渲染器身份稳定，查询刷新与操作状态变化不会卸载菜单或重命名草稿。
const AssetCellContext = createContext<{
  name: (entry: AssetEntry) => ReactNode
  actions: (entry: AssetEntry) => ReactNode
} | null>(null)
function AssetNameCell({ row }: CellContext<DataGridFeatures, AssetEntry>) {
  return useContext(AssetCellContext)?.name(row.original)
}
function AssetActionsCell({ row }: CellContext<DataGridFeatures, AssetEntry>) {
  return useContext(AssetCellContext)?.actions(row.original)
}

type LockTarget = { kind: "entry" | "connection"; id: string; name: string }
/** 验证通过后继续用户原本的操作：预览、下载或解除锁定。 */
type UnlockPurpose =
  { kind: "download"; asset: Asset } | { kind: "unlock"; target: LockTarget }

const SORT_OPTIONS = [
  { value: "name", label: "名称升序", column: "name", desc: false },
  { value: "name-desc", label: "名称降序", column: "name", desc: true },
  { value: "date", label: "最近修改", column: "time", desc: true },
  { value: "date-asc", label: "最早修改", column: "time", desc: false },
  { value: "size", label: "大小降序", column: "size", desc: true },
  { value: "size-asc", label: "大小升序", column: "size", desc: false },
]

/** 新建草稿与现有文件夹使用相同的图标和尺寸。 */
function FolderGlyph({ large = false }: { large?: boolean }) {
  return (
    <FolderIcon
      aria-hidden="true"
      className={cn(
        "shrink-0 text-amber-500 dark:text-amber-400",
        "fill-amber-400/30 dark:fill-amber-400/20",
        large ? "size-16" : "size-7"
      )}
    />
  )
}

/** 网格图标与文件缩略图共用等高区域，使同一行的名称对齐。 */
const EntryIcon = ({
  entry,
  large = false,
}: {
  entry: AssetEntry
  large?: boolean
}) => {
  if (isEntryLocked(entry))
    return (
      <LockIcon
        aria-label="已加锁"
        className={cn(
          "shrink-0",
          entry.kind === "folder"
            ? "text-amber-500 dark:text-amber-400"
            : "text-muted-foreground",
          large ? "size-14" : "size-7"
        )}
      />
    )
  if (entry.kind === "file")
    return <AssetThumbnail entry={entry} large={large} />
  return <FolderGlyph large={large} />
}

/** 预览和名称共用打开入口，多选时持续显示每张卡片的复选框。 */
function AssetTile({
  entry,
  name,
  actions,
  checked,
  selecting,
  onSelect,
  onDownload,
}: {
  entry: AssetEntry
  name: ReactNode
  actions: ReactNode
  checked: boolean
  selecting: boolean
  onSelect: (id: string, checked: boolean) => void
  onDownload?: (entry: Asset) => void
}) {
  return (
    <Card
      role="listitem"
      data-row-id={entry.id}
      size="sm"
      className={cn(
        "group/entry relative min-w-0 bg-muted/40 transition-colors hover:bg-muted/70 hover:ring-foreground/30 focus-within:ring-foreground/50 motion-reduce:transition-none",
        checked &&
          "bg-accent ring-2 ring-primary hover:ring-primary focus-within:ring-primary"
      )}
    >
      <CardContent>
        <div className="flex h-40 items-center justify-center overflow-hidden">
          <div className="flex size-full items-center justify-center transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-safe:group-hover/entry:scale-105 motion-reduce:transition-none">
            <EntryIcon entry={entry} large />
          </div>
        </div>
        <div
          className={cn(
            "absolute top-2 left-2 z-10 flex size-8 items-center justify-center transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            !selecting &&
              "[@media(hover:hover)]:opacity-0 group-hover/entry:opacity-100 group-focus-within/entry:opacity-100"
          )}
        >
          <Checkbox
            aria-label={`选择：${entry.name}`}
            className="bg-background"
            checked={checked}
            onCheckedChange={(checked) => onSelect(entry.id, checked)}
          />
        </div>
        {entry.kind === "file" && onDownload && (
          <div className="absolute top-3 right-3 z-10 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] [@media(hover:hover)]:opacity-0 group-hover/entry:opacity-100 group-focus-within/entry:opacity-100 motion-reduce:transition-none">
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label={`下载：${entry.name}`}
              title="下载"
              onClick={() => onDownload(entry)}
            >
              <DownloadIcon aria-hidden="true" />
            </Button>
          </div>
        )}
      </CardContent>
      <CardFooter className="min-w-0 gap-1 bg-card">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {name}
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {entry.kind === "file"
              ? `${fileNameParts(entry.name).extension.slice(1).toUpperCase() || assetKind(entry)} · ${formatSize(entry.size)}`
              : "文件夹"}
          </span>
        </div>
        <div className="relative">{actions}</div>
      </CardFooter>
    </Card>
  )
}

/** 目录状态由 URL 定位，列表、网格、预览及批量操作共用同一资产快照。 */
export function Assets() {
  const { data: baseData, busyIds } = useWorkbench()
  const {
    status,
    overview,
    userId,
    revision,
    unlocked,
    entries: cachedEntries,
  } = useAssets()
  const data = {
    ...baseData,
    assets: [
      ...new Map(
        [
          ...baseData.assets,
          ...cachedEntries.filter((entry) => entry.kind === "file"),
        ].map((entry) => [entry.id, entry])
      ).values(),
    ],
    assetFolders: [
      ...new Map(
        [
          ...cachedEntries.filter((entry) => entry.kind === "folder"),
          ...baseData.assetFolders,
        ].map((entry) => [entry.id, entry])
      ).values(),
    ],
  }
  useEffect(() => {
    const release = activateResource("assets")
    if (userId) void loadAssets()
    return () => {
      release()
      relockAssets()
    }
  }, [userId])
  const [params, setParams] = useSearchParams()
  const connectionId = params.get("connection") ?? "all"
  const parentId = params.get("folder")
  const viewParam =
    params.get("view") ??
    (connectionId === "all" && !parentId
      ? (overview.views.find((record) => record.builtinKey === "files")?.id ??
        overview.views[0]?.id ??
        "files")
      : "files")
  const savedView = overview.views.find(
    (record) => record.id === viewParam || record.builtinKey === viewParam
  )
  const view = savedView?.builtinKey ?? viewParam
  const [editingView, setEditingView] = useState<AssetView | "new" | null>(null)
  const [deletingView, setDeletingView] = useState<AssetView | null>(null)
  const [sorting, setSorting] = useState<SortingState>([])
  const [preferredLayout, setPreferredLayout] = useState<AssetLayout>(() => {
    try {
      return localStorage.getItem("assetLayout") === ASSET_LAYOUT.GRID
        ? ASSET_LAYOUT.GRID
        : ASSET_LAYOUT.LIST
    } catch {
      // Browsers can block storage on an embedded app origin.
      return ASSET_LAYOUT.LIST
    }
  })
  const layout =
    (params.get("layout") ?? preferredLayout) === ASSET_LAYOUT.GRID
      ? ASSET_LAYOUT.GRID
      : ASSET_LAYOUT.LIST
  const [search, setSearch] = useState("")
  const [compact, setCompact] = useState(false)
  /** 按可用宽度收起次要列，侧栏切换也会改变列表宽度。 */
  const measureList = useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      // 固定列占 692px，文件名至少保留 180px。
      setCompact(entry.contentRect.width < 872)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const { query, rule, setQuery } = useRuleQuery(assetQueryToRule, toast.error)
  const [unlockPurpose, setUnlockPurpose] = useState<UnlockPurpose | null>(null)
  const [configuring, setConfiguring] = useState<
    StorageConnection | "new" | null
  >(null)
  const [upload, setUpload] = useState<{
    files?: File[]
  } | null>(null)
  const [transfersOpen, setTransfersOpen] = useState(false)
  const [fileDragDepth, setFileDragDepth] = useState(0)
  const [action, setAction] = useState<AssetAction | null>(null)
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null)
  const [renaming, setRenaming] = useState<RenameDraft | null>(null)
  const [folderDraft, setFolderDraft] = useState<FolderDraft | null>(null)
  const creating = folderDraft !== null
  const [contextId, setContextId] = useState<string | null>(null)
  useEffect(() => {
    setFolderDraft(null)
  }, [connectionId, parentId, view])
  const [detailId, setDetailId] = useState<string | null>(null)
  const [failedFile, setFailedFile] = useState<string | null>(null)
  const connection = data.connections.find(
    (source) => source.id === connectionId
  )
  const trail = folderTrail(data, parentId)
  const trashIds = trashedEntryIds(data)
  const entries = assetEntries(data)
  const folder = data.assetFolders.find(
    (entry) =>
      entry.id === parentId &&
      entry.connectionId === connectionId &&
      !trashIds.has(entry.id)
  )
  // 尚未配置是正常空态，不发起文件查询或深链详情请求。
  const hasStorage = overview.connections.length > 0
  const needsStorage = status === "ready" && !hasStorage
  const invalidView =
    status === "ready" &&
    connectionId === "all" &&
    !parentId &&
    !["trash", "connections"].includes(view) &&
    !savedView
  const invalidLocation =
    invalidView ||
    (status === "ready" &&
      view === "files" &&
      ((connectionId !== "all" && !connection) || (!!parentId && !folder)))
  // 工作台刷新会重新挂载入口页。只在首次进入且没有显式目标时恢复，避免手动返回全部文件时回跳。
  const embedded = window.parent !== window
  const directoryKey = embedded && userId ? `assets:directory:${userId}` : null
  const [restoring, setRestoring] = useState(embedded && !params.size)
  useLayoutEffect(() => {
    if (!restoring || !directoryKey || status !== "ready") return
    if (params.size) {
      setRestoring(false)
      return
    }
    let saved: URLSearchParams
    try {
      saved = new URLSearchParams(sessionStorage.getItem(directoryKey) ?? "")
    } catch {
      // 浏览器阻止内嵌存储时，仍可从全部文件开始浏览。
      setRestoring(false)
      return
    }
    const source = saved.get("connection")
    const parent = saved.get("folder")
    if (
      !source ||
      !overview.connections.some((item) => item.id === source) ||
      (parent &&
        (trashIds.has(parent) ||
          !overview.folders.some(
            (item) => item.id === parent && item.connectionId === source
          )))
    ) {
      setRestoring(false)
      return
    }
    // 只恢复已验证的目录标识，不重放上传弹窗或文件预览。
    const next = new URLSearchParams({ connection: source })
    if (parent) next.set("folder", parent)
    setParams(next, { replace: true })
  }, [restoring, directoryKey, status, params, overview, trashIds, setParams])

  const rememberDirectory =
    view === "files" && connectionId !== "all" && !invalidLocation
  useEffect(() => {
    if (!directoryKey || restoring || status !== "ready") return
    try {
      if (rememberDirectory) {
        const current = new URLSearchParams({ connection: connectionId })
        if (parentId) current.set("folder", parentId)
        sessionStorage.setItem(directoryKey, current.toString())
      } else {
        sessionStorage.removeItem(directoryKey)
      }
    } catch {
      // 存储不可写时，目录导航仍由当前页面的 URL 管理。
    }
  }, [
    directoryKey,
    restoring,
    status,
    rememberDirectory,
    connectionId,
    parentId,
  ])
  const searching = !!search.trim() || query.rules.length > 0
  const firstSort = sorting[0]
  const tableSort =
    SORT_OPTIONS.find(
      (option) =>
        option.column === firstSort?.id && option.desc === firstSort?.desc
    )?.value ?? ""
  const result = useAssetQuery(
    {
      connectionId,
      parentId,
      viewId:
        connectionId === "all" &&
        !parentId &&
        view !== "trash" &&
        view !== "connections"
          ? (savedView?.id ?? (/^[1-9]\d*$/.test(view) ? view : ""))
          : "",
      trash: view === "trash",
      search,
      filterQuery: rule,
      sort: tableSort,
    },
    !restoring &&
      status === "ready" &&
      hasStorage &&
      view !== "connections" &&
      !invalidLocation
  )
  const records = result.entries
  const fileId = params.get("file")
  const fileInQuery = records.some((entry) => entry.id === fileId)
  const fileError = !!fileId && failedFile === fileId && !fileInQuery
  useEffect(() => {
    const legacyFolder =
      parentId && !/^[1-9]\d*$/.test(parentId) ? parentId : null
    const requestedId = fileId ?? legacyFolder
    if (!requestedId || !userId || !hasStorage) return
    // 已鉴权列表包含文件时复用元数据；深链不在当前批次中才补读详情。
    if (!legacyFolder && (fileInQuery || result.status === "loading")) return
    const controller = new AbortController()
    void assetApi
      .entry(requestedId, controller.signal)
      .then((entry) => {
        if (!controller.signal.aborted) {
          setFailedFile(null)
          rememberEntries([entry], userId)
          if (entry.id !== requestedId)
            setParams(
              (current) => {
                const next = new URLSearchParams(current)
                next.set("connection", entry.connectionId)
                if (entry.kind === "file") {
                  next.set("file", entry.id)
                  if (entry.parentId) next.set("folder", entry.parentId)
                  else next.delete("folder")
                } else next.set("folder", entry.id)
                next.delete("view")
                return next
              },
              { replace: true }
            )
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setFailedFile(requestedId)
        toast.error(error instanceof Error ? error.message : "文件不可用", {
          id: "asset-file",
          action: { label: "重试", onClick: () => void loadAssets(true) },
        })
      })
    return () => controller.abort()
  }, [
    fileId,
    parentId,
    userId,
    revision,
    hasStorage,
    setParams,
    fileInQuery,
    result.status,
  ])
  const selection = useRecordSelection<AssetEntry>(
    records,
    Checkbox,
    (entry) => entry.name
  )
  const {
    selected,
    ids: selectedKeys,
    selectAll,
    toggle: toggleSelected,
    clear: clearSelection,
  } = selection
  const { run, download, remove, restore, busy, error, clearError } =
    useAssetOperations(clearSelection)
  /** 搜索词变化后清空上一批结果的选择。 */
  const updateSearch = (value: string) => {
    setSearch(value)
    clearSelection()
  }
  const previewFile = data.assets.find(
    (asset) =>
      asset.id === params.get("file") &&
      !trashIds.has(asset.id) &&
      !("hidden" in asset && asset.hidden)
  )
  const detail = entries.find((entry) => entry.id === detailId)
  // 打开（含深链）加锁文件或租约到期时，预览让位给解锁弹窗，验证后回到同一文件。
  const lockedPreview = !!previewFile && isEntryLocked(previewFile) && !unlocked
  const location =
    view === "files" && connection && !invalidLocation
      ? (folder ?? connection)
      : null
  const title =
    folder?.name ??
    connection?.name ??
    savedView?.name ??
    VIEW_NAMES[view] ??
    "文件资产"
  // 当前位置由顶栏标题显示，路径只包含可返回的上级。
  const ancestors = trail.slice(0, -1)
  const parentFolder = ancestors.at(-1)
  const canUpload = data.connections.some(
    (source) => source.status === "connected"
  )
  // Consume the Agent link once, after the initial storage snapshot is available.
  useEffect(() => {
    const dialog = params.get("dialog")
    if (status !== "ready" || dialog !== "upload") return
    if (canUpload) setUpload({})
    else setConfiguring("new")
    const next = new URLSearchParams(params)
    next.delete("dialog")
    setParams(next, { replace: true })
  }, [status, params, setParams, canUpload])
  const uploadTarget =
    connection ??
    data.connections.find((source) => source.status === "connected")
  const directUploadTarget =
    view === "files" && connection?.status === "connected" && !invalidLocation
      ? {
          connectionId: connection.id,
          parentId,
          label: folder?.name ?? connection.name,
        }
      : null

  /** 导航清空当前页选择，重新打开同一目录也回到首页。 */
  const navigate = (
    sourceId: string,
    folderId: string | null = null,
    nextView = "files"
  ) => {
    result.setPagination({ ...result.pagination, pageIndex: 0 })
    result.retry()
    const next = new URLSearchParams()
    if (sourceId !== "all") next.set("connection", sourceId)
    if (folderId) next.set("folder", folderId)
    if (nextView !== "files") next.set("view", nextView)
    if (layout !== preferredLayout) next.set("layout", layout)
    setSearch("")
    setQuery(createFilterQuery())
    clearSelection()

    setSorting([])
    setRenaming(null)
    clearError()
    setParams(next)
  }
  const locate = (entry: AssetEntry) => {
    setDetailId(null)
    if (trashIds.has(entry.id)) navigate("all", null, "trash")
    else navigate(entry.connectionId, entry.parentId)
  }
  const openUpload = (files?: File[]) => {
    if (canUpload) setUpload({ files })
    else setConfiguring("new")
  }
  const directDropUpload = directUploadTarget
    ? async (files: File[]) => {
        await enqueueAssetFiles(
          data,
          directUploadTarget.connectionId,
          directUploadTarget.parentId,
          files
        )
        setTransfersOpen(true)
      }
    : undefined
  const openEntry = (entry: AssetEntry) => {
    if (view === "trash") setDetailId(entry.id)
    else if (entry.kind === "folder") {
      navigate(entry.connectionId, entry.id)
      void run(() => recordOpened(entry.id))
    } else {
      // 加锁文件同样写入URL，未验证时由下方派生的解锁弹窗接管，验证后直接进入预览。
      const next = new URLSearchParams(params)
      next.set("file", entry.id)
      setParams(next)
    }
  }
  /** 加锁直接提交；解除锁定使用账户验证，当前会话未验证时先弹出密码或通行密钥验证。 */
  const toggleLock = (target: LockTarget, locked: boolean) => {
    if (!locked && !unlocked) setUnlockPurpose({ kind: "unlock", target })
    else applyLock(target, locked)
  }
  const applyLock = (target: LockTarget, locked: boolean) => {
    void run(
      () =>
        target.kind === "connection"
          ? lockConnection(target.id, locked)
          : lockEntry(target.id, locked),
      locked ? "已加锁" : "已解除锁定"
    )
  }
  /** 加锁文件下载前同样需要验证。 */
  const downloadEntry = (asset: Asset) => {
    if (isEntryLocked(asset) && !unlocked)
      setUnlockPurpose({ kind: "download", asset })
    else download(asset)
  }
  const entryHref = (entry: AssetEntry) => {
    const href =
      entry.kind === "file"
        ? assetHref(entry)
        : `/?${new URLSearchParams({ connection: entry.connectionId, folder: entry.id })}`
    return layout === preferredLayout ? href : `${href}&layout=${layout}`
  }
  /** 菜单只使用触发它的目标，右键其他目录时不能借用当前目录的锁。 */
  const renderLocation: LocationRenderer = (target, row) => (
    <LocationMenu
      key={`${"connectionId" in target ? "folder" : "storage"}:${target.id}`}
      location={target}
      disabled={status !== "ready" || busy}
      onManage={setConfiguring}
      onLock={() =>
        toggleLock(
          {
            kind: "connectionId" in target ? "entry" : "connection",
            id: target.id,
            name: target.name,
          },
          !target.locked
        )
      }
      onStar={(record) => {
        void run(() => starEntries([record.id], !record.starred))
      }}
    >
      {row}
    </LocationMenu>
  )
  /** 目标唯一时直接命名，聚合视图仍允许选择目标存储和目录。 */
  const newFolder = () => {
    if (location && !panelState) {
      setRenaming(null)
      setFolderDraft({ name: "新建文件夹", pending: false, error: "" })
    } else setAction({ mode: "new", ids: [] })
  }
  const contextEntry = records.find((record) => record.id === contextId)
  /** 两种布局保留同一组文件操作和解锁流程。 */
  const actionsFor = (entry: AssetEntry, context = false) => (
    <AssetActions
      context={context}
      menuOnly={context || layout === ASSET_LAYOUT.GRID || compact}
      entry={entry}
      trash={view === "trash"}
      onAction={setAction}
      onRename={(record) =>
        setRenaming({
          id: record.id,
          value:
            record.kind === "file"
              ? fileNameParts(record.name).stem
              : record.name,
          pending: false,
          error: "",
        })
      }
      onDownload={downloadEntry}
      onStar={(record) => {
        void run(() => starEntries([record.id], !record.starred))
      }}
      onTrash={remove}
      onRestore={restore}
      onDelete={setDeleteIds}
      onLocate={locate}
      onDetails={(record) => setDetailId(record.id)}
      onThumbnailRetry={(record) => {
        void run(() => retryAssetThumbnail(record.id), "已加入生成队列")
      }}
      onLock={(record, locked) =>
        toggleLock({ kind: "entry", id: record.id, name: record.name }, locked)
      }
    />
  )
  /** 网格将名称链接扩展到整张卡片，菜单与多选控件单独接收点击。 */
  const nameFor = (entry: AssetEntry, preview = false) => (
    <div
      className={cn("flex min-w-0 items-center gap-3", !preview && "relative")}
    >
      {!preview && <EntryIcon entry={entry} />}
      {renaming?.id === entry.id ? (
        <InlineRename
          key={entry.id}
          entry={entry}
          draft={renaming}
          onChange={(changes) =>
            setRenaming((current) =>
              current?.id === entry.id ? { ...current, ...changes } : current
            )
          }
          onClose={() => {
            setRenaming((current) =>
              current?.id === entry.id ? null : current
            )
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>(
                  `[data-asset-name-id="${entry.id}"]`
                )
                ?.focus()
            )
          }}
        />
      ) : view === "trash" ? (
        <Button
          type="button"
          size="sm"
          variant="link"
          className={cn(
            "min-w-0 font-normal",
            preview
              ? "w-full justify-start after:absolute after:inset-0"
              : "justify-start"
          )}
          onClick={() => setDetailId(entry.id)}
        >
          <span className="truncate">{entry.name}</span>
        </Button>
      ) : (
        <Link
          className={cn(
            "min-w-0 text-sm font-normal transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-ring",
            "w-full truncate after:absolute after:inset-0",
            preview && "font-medium"
          )}
          title={entry.name}
          data-asset-name-id={entry.id}
          to={entryHref(entry)}
          onClick={(event) => {
            if (
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault()
              openEntry(entry)
            }
          }}
        >
          <span className="w-full truncate">{entry.name}</span>
        </Link>
      )}
      {entry.starred && (
        <StarIcon
          className="size-3.5 shrink-0 fill-amber-400 text-amber-500 dark:fill-amber-400 dark:text-amber-400"
          aria-label="已收藏"
        />
      )}
    </div>
  )
  /** 窄屏摘要与桌面时间列遵循同一视图的时间语义。 */
  const entryTime = (entry: AssetEntry) =>
    view === "trash"
      ? (entry.trashedAt ?? entry.createdAt)
      : view === "recent"
        ? (entry.lastOpenedAt ?? entry.createdAt)
        : (entry.updatedAt ?? entry.createdAt)
  /** 文件名下的摘要在窄屏按字段换行，保留完整时间。 */
  const listName = (entry: AssetEntry) => {
    if (!compact) return nameFor(entry)
    const source = data.connections.find(
      (item) => item.id === entry.connectionId
    )
    return (
      <div className="flex min-w-0 flex-col gap-1">
        {nameFor(entry)}
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
          <span className="truncate">
            {entry.kind === "file"
              ? `${assetKind(entry)} · ${formatSize(entry.size)}`
              : "文件夹"}
            {source && ` · ${source.name}`}
          </span>
          <span>{formatDateTime(entryTime(entry))}</span>
        </div>
      </div>
    )
  }
  const metadataColumns: RecordColumn<AssetEntry>[] = [
    {
      id: "kind",
      header: "类型",
      size: 96,
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">
          {row.original.kind === "folder" ? "文件夹" : assetKind(row.original)}
        </span>
      ),
    },
    {
      id: "size",
      accessorFn: (entry) => (entry.kind === "file" ? entry.size : 0),
      header: "大小",
      enableSorting: true,
      size: 96,
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground tabular-nums">
          {row.original.kind === "file" ? formatSize(row.original.size) : "—"}
        </span>
      ),
    },
    {
      accessorKey: "connectionId",
      header: "存储",
      size: 160,
      cell: ({ row }) => {
        const source = data.connections.find(
          (connection) => connection.id === row.original.connectionId
        )
        return (
          <span
            className="block truncate text-xs text-muted-foreground"
            title={source?.name}
          >
            {source?.name ?? "—"}
          </span>
        )
      },
    },
    {
      id: "time",
      accessorFn: entryTime,
      size: 172,
      enableSorting: true,
      header:
        view === "trash"
          ? "删除时间"
          : view === "recent"
            ? "访问时间"
            : "修改时间",
      dataType: "datetime",
    },
  ]
  const columns: RecordColumn<AssetEntry>[] = [
    selection.column,
    {
      accessorKey: "name",
      header: "名称",
      enableSorting: true,
      size: compact ? 120 : 180,
      meta: { fillWidth: true },
      cell: AssetNameCell,
    },
    ...(compact ? [] : metadataColumns),
    {
      id: "actions",
      header: () => <span className="sr-only">操作</span>,
      size: compact ? 56 : 120,
      meta: { align: "center" },
      cell: AssetActionsCell,
    },
  ]
  /** 清空筛选并退出当前选择。 */
  const clearFilters = () => {
    clearSelection()
    setSearch("")
    setQuery(createFilterQuery())
  }
  const empty = (
    <EmptyState
      icon={
        searching ? SearchIcon : view === "files" ? FolderOpenIcon : undefined
      }
      title={
        searching
          ? "没有匹配的文件"
          : view === "trash"
            ? "回收站为空"
            : view === "starred"
              ? "暂无收藏"
              : view === "recent"
                ? "暂无访问记录"
                : "文件夹为空"
      }
      action={
        searching ? "清除筛选" : view === "files" ? "上传文件" : "查看全部文件"
      }
      onAction={
        searching
          ? clearFilters
          : view === "files"
            ? () => openUpload()
            : () => navigate("all")
      }
    />
  )
  const panelState = needsStorage ? (
    <EmptyState
      title="暂时没有配置存储"
      action="配置存储"
      onAction={() => setConfiguring("new")}
    />
  ) : invalidLocation ? (
    <EmptyState
      title={invalidView ? "视图不可用" : "目录不可用"}
      action="返回全部文件"
      onAction={() => navigate("all")}
    />
  ) : status === "error" || result.status === "error" ? (
    <EmptyState
      title="文件读取失败"
      action="重试"
      onAction={() => {
        void loadAssets()
        result.retry()
      }}
    />
  ) : undefined
  const loading =
    !panelState && (status === "loading" || result.status === "loading")
  const content = useViewMotion(
    JSON.stringify([view, connectionId, parentId]),
    view !== "connections" && loading
  )
  // 没有选中文件时仍要保留失败操作的重试入口。
  const batchActions = (selected.length > 0 ||
    error ||
    fileError ||
    connection?.status === "error") && (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="批量文件操作"
            title="批量文件操作"
          />
        }
      >
        <MoreHorizontalIcon aria-hidden="true" />
        <span className="hidden sm:inline">批量操作</span>
        {selected.length > 0 && (
          <span
            className="w-5 text-xs tabular-nums"
            role="status"
            aria-label={`已选 ${selected.length} 项`}
          >
            {selected.length}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {view === "trash" ? (
          <>
            <DropdownMenuItem
              disabled={busy || !selected.length}
              onClick={() => restore(selectedKeys)}
            >
              <RotateCcwIcon aria-hidden="true" />
              恢复
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              disabled={busy || !selected.length}
              onClick={() => setDeleteIds(selectedKeys)}
            >
              <Trash2Icon aria-hidden="true" />
              彻底删除
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem
              disabled={
                busy ||
                !selected.length ||
                selected.some((entry) => entry.kind === "folder")
              }
              onClick={() => {
                void run(
                  async () => {
                    for (const entry of selected)
                      if (entry.kind === "file") await downloadAsset(entry)
                  },
                  undefined,
                  "下载失败"
                )
              }}
            >
              <DownloadIcon aria-hidden="true" />
              下载
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy || !selected.length}
              onClick={() => setAction({ mode: "move", ids: selectedKeys })}
            >
              <FolderInputIcon aria-hidden="true" />
              移动
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy || !selected.length}
              onClick={() => setAction({ mode: "copy", ids: selectedKeys })}
            >
              <CopyIcon aria-hidden="true" />
              复制
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy || !selected.length}
              onClick={() => {
                void run(() =>
                  starEntries(
                    selectedKeys,
                    !selected.every((entry) => entry.starred)
                  )
                )
              }}
            >
              <StarIcon aria-hidden="true" />
              {selected.length && selected.every((entry) => entry.starred)
                ? "取消收藏"
                : "收藏"}
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              disabled={busy || !selected.length}
              onClick={() => remove(selectedKeys)}
            >
              <Trash2Icon aria-hidden="true" />
              移入回收站
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!selected.length} onClick={clearSelection}>
          <XIcon aria-hidden="true" />
          取消选择
        </DropdownMenuItem>
        {(error || (fileError && fileId) || connection?.status === "error") && (
          <DropdownMenuSeparator />
        )}
        {error && (
          <DropdownMenuItem disabled={busy} onClick={error.retry}>
            <RotateCcwIcon aria-hidden="true" />
            重试操作
          </DropdownMenuItem>
        )}
        {fileError && fileId && (
          <DropdownMenuItem onClick={() => void loadAssets(true)}>
            <RotateCcwIcon aria-hidden="true" />
            重试文件
          </DropdownMenuItem>
        )}
        {connection?.status === "error" && (
          <DropdownMenuItem
            disabled={busyIds.includes(connection.id)}
            onClick={() => void refreshConnection("storage", connection.id)}
          >
            <RotateCcwIcon aria-hidden="true" />
            重试连接
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const sortValue = tableSort || savedView?.sort || "name"
  const activeSort = SORT_OPTIONS.find((option) => option.value === sortValue)
  // 服务端会采用视图默认排序，列表箭头和网格菜单应同步反映它。
  const headerSort = activeSort
    ? [{ id: activeSort.column, desc: activeSort.desc }]
    : []
  const toolbar = (
    <>
      <InputGroup className="mr-auto max-sm:basis-full sm:max-w-72">
        <InputGroupInput
          disabled={needsStorage || invalidLocation}
          aria-label="搜索文件"
          placeholder={compact ? "搜索文件" : "搜索文件名称"}
          value={search}
          onChange={(event) => updateSearch(event.target.value)}
        />
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        {search && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              type="button"
              size="icon-xs"
              aria-label="清空搜索"
              onClick={() => updateSearch("")}
            >
              <XIcon aria-hidden="true" />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
      {layout === ASSET_LAYOUT.GRID && !panelState && (
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm text-muted-foreground hover:text-foreground sm:mr-2">
          {selectAll}
          {!compact && <span aria-hidden="true">全选</span>}
        </label>
      )}
      {batchActions}
      <RuleFilters
        disabled={needsStorage || invalidLocation}
        fields={assetRuleFields(overview.connections, overview.folders)}
        query={query}
        onQueryChange={(next) => {
          if (setQuery(next)) clearSelection()
        }}
      />
      {!panelState &&
        (layout === ASSET_LAYOUT.LIST
          ? compact
          : view !== "recent" && view !== "trash") && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size={compact ? "icon-sm" : "sm"}
                  variant="outline"
                  aria-label="文件排序"
                  title="文件排序"
                />
              }
            >
              <ArrowDownAZIcon aria-hidden="true" />
              {!compact && (activeSort?.label ?? "排序")}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={sortValue}
                onValueChange={(value) => {
                  const option = SORT_OPTIONS.find(
                    (option) => option.value === value
                  )
                  if (option)
                    setSorting([{ id: option.column, desc: option.desc }])
                  clearSelection()
                }}
              >
                {SORT_OPTIONS.map((option) => (
                  <DropdownMenuRadioItem
                    closeOnClick
                    key={option.value}
                    value={option.value}
                  >
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      <ViewModeSwitch<AssetLayout>
        className="max-sm:ml-auto"
        aria-label="文件视图"
        value={layout}
        onValueChange={(mode) => {
          setPreferredLayout(mode)
          try {
            localStorage.setItem("assetLayout", mode)
          } catch {
            toast.error("当前浏览器无法保存布局偏好")
          }
          // 只有带布局覆盖的分享链接才需要改写 URL，普通切换避免重复触发路由渲染。
          if (params.has("layout")) {
            const next = new URLSearchParams(params)
            next.delete("layout")
            setParams(next, { replace: true })
          }
        }}
        options={[
          {
            value: ASSET_LAYOUT.LIST,
            label: "列表视图",
            icon: <ListIcon aria-hidden="true" />,
          },
          {
            value: ASSET_LAYOUT.GRID,
            label: "网格视图",
            icon: <Grid2X2Icon aria-hidden="true" />,
          },
        ]}
      />
    </>
  )
  // 草稿随视图切换保留，切换目录时清空，始终在当前页最前面编辑。
  const folderEditor =
    folderDraft && location ? (
      <InlineNewFolder
        connectionId={connectionId}
        parentId={parentId}
        grid={layout === ASSET_LAYOUT.GRID}
        draft={folderDraft}
        setDraft={setFolderDraft}
      />
    ) : null
  return (
    <AssetCellContext value={{ name: listName, actions: actionsFor }}>
      <AssetNavigation
        data={data}
        status={status}
        connectionId={connectionId}
        parentId={parentId}
        view={view}
        onNavigate={navigate}
        renderLocation={renderLocation}
        onAdd={() => setConfiguring("new")}
        views={overview.views}
        onAddView={() => setEditingView("new")}
      />
      <WorkbenchScreen
        title={location ? renderLocation(location) : title}
        navigation={
          view === "files" &&
          connection && (
            <>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="返回上级目录"
                onClick={() =>
                  parentId
                    ? navigate(connectionId, folder?.parentId ?? null)
                    : navigate("all")
                }
              >
                <ArrowLeftIcon aria-hidden="true" />
              </Button>
              <Breadcrumb
                aria-label="文件路径"
                className="hidden min-w-0 max-w-[40%] lg:block"
              >
                <BreadcrumbList className="flex-nowrap">
                  <BreadcrumbItem>
                    <BreadcrumbLink
                      render={
                        <Link
                          to="/"
                          onClick={(event) => {
                            event.preventDefault()
                            navigate("all")
                          }}
                        />
                      }
                    >
                      全部文件
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                  {folder && (
                    <>
                      <BreadcrumbItem className="min-w-0">
                        <BreadcrumbLink
                          className="truncate"
                          title={connection.name}
                          render={
                            <Link
                              to={`/?connection=${encodeURIComponent(connectionId)}`}
                              onClick={(event) => {
                                event.preventDefault()
                                navigate(connectionId)
                              }}
                            />
                          }
                        >
                          {connection.name}
                        </BreadcrumbLink>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                    </>
                  )}
                  {ancestors.length > 1 && (
                    <>
                      <BreadcrumbItem>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label="上级目录列表"
                              />
                            }
                          >
                            <MoreHorizontalIcon aria-hidden="true" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent className="w-56">
                            {ancestors.slice(0, -1).map((ancestor) => (
                              <DropdownMenuItem
                                key={ancestor.id}
                                onClick={() =>
                                  navigate(connectionId, ancestor.id)
                                }
                              >
                                <span className="truncate">
                                  {ancestor.name}
                                </span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                    </>
                  )}
                  {parentFolder && (
                    <>
                      <BreadcrumbItem className="min-w-0">
                        <BreadcrumbLink
                          className="truncate"
                          title={parentFolder.name}
                          render={
                            <Link
                              to={`/?connection=${encodeURIComponent(connectionId)}&folder=${encodeURIComponent(parentFolder.id)}`}
                              onClick={(event) => {
                                event.preventDefault()
                                navigate(connectionId, parentFolder.id)
                              }}
                            />
                          }
                        >
                          {parentFolder.name}
                        </BreadcrumbLink>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                    </>
                  )}
                </BreadcrumbList>
              </Breadcrumb>
            </>
          )
        }
        actions={
          <>
            {savedView && !connection && view !== "connections" && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="视图操作"
                      title="视图操作"
                    />
                  }
                >
                  <MoreHorizontalIcon aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-40">
                  <DropdownMenuItem onClick={() => setEditingView(savedView)}>
                    <PencilIcon aria-hidden="true" />
                    编辑视图
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={overview.views.length <= 1}
                    onClick={() => setDeletingView(savedView)}
                  >
                    <Trash2Icon aria-hidden="true" />
                    {overview.views.length <= 1
                      ? "至少保留一个视图"
                      : "删除视图"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <UploadTransfers
              open={transfersOpen}
              onOpenChange={setTransfersOpen}
              directDropLabel={directUploadTarget?.label}
              onDirectDrop={directDropUpload}
              onUpload={(files) => openUpload(files)}
            />
            {view === "connections" ? (
              <Button
                type="button"
                size="sm"
                onClick={() => setConfiguring("new")}
              >
                <PlusIcon aria-hidden="true" />
                添加存储
              </Button>
            ) : (
              hasStorage && (
                <>
                  <span
                    aria-hidden="true"
                    className="hidden h-4 border-l sm:block"
                  />
                  <Button
                    type="button"
                    size={compact ? "icon-sm" : "sm"}
                    variant="ghost"
                    title="新建文件夹"
                    aria-label="新建文件夹"
                    disabled={invalidLocation || creating}
                    onClick={newFolder}
                  >
                    <FolderPlusIcon aria-hidden="true" />
                    {!compact && "新建文件夹"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={invalidLocation}
                    title="上传"
                    onClick={() => openUpload()}
                  >
                    <UploadIcon aria-hidden="true" />
                    <span className="sr-only sm:not-sr-only">上传</span>
                  </Button>
                </>
              )
            )}
          </>
        }
      >
        {view === "connections" ? (
          <div ref={content} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <ConnectionsTable
              kind="storage"
              onEdit={setConfiguring}
              onAdd={() => setConfiguring("new")}
              onToggleLock={(connection, locked) =>
                toggleLock(
                  {
                    kind: "connection",
                    id: connection.id,
                    name: connection.name,
                  },
                  locked
                )
              }
            />
          </div>
        ) : (
          <div
            className="relative flex min-h-0 min-w-0 flex-1 flex-col"
            onDragEnter={(event) => {
              // 子元素切换会先进入再离开，计数可避免拖过列表行时提示闪烁。
              if (event.dataTransfer.types.includes("Files"))
                setFileDragDepth((depth) => depth + 1)
            }}
            onDragLeave={(event) => {
              if (event.dataTransfer.types.includes("Files"))
                setFileDragDepth((depth) => Math.max(0, depth - 1))
            }}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes("Files")) return
              event.preventDefault()
              event.dataTransfer.dropEffect = invalidLocation ? "none" : "copy"
            }}
            onDrop={(event) => {
              if (event.dataTransfer.types.includes("Files")) {
                event.preventDefault()
                setFileDragDepth(0)
                if (invalidLocation) return
                const transfer = event.dataTransfer
                void run(async () => {
                  const files = await droppedFiles(transfer)
                  if (!files.length) {
                    toast.info("没有可添加的文件")
                    return
                  }
                  if (directDropUpload) await directDropUpload(files)
                  else openUpload(files)
                })
              }
            }}
          >
            {fileDragDepth > 0 && !invalidLocation && (
              <div
                role="status"
                className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-foreground/50 bg-background/95 p-4 text-sm font-medium motion-safe:animate-in motion-safe:fade-in motion-safe:duration-100 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]"
              >
                <UploadIcon
                  aria-hidden="true"
                  className="size-8"
                  strokeWidth={1.5}
                />
                <span className="max-w-full truncate">
                  {!canUpload
                    ? "请先添加存储连接"
                    : directUploadTarget
                      ? `松开上传至「${directUploadTarget.label}」`
                      : "松开选择上传位置"}
                </span>
              </div>
            )}
            <div
              ref={measureList}
              className={cn(
                "flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3 sm:px-4",
                panelState ? "pb-3" : "pb-1"
              )}
            >
              {toolbar}
            </div>
            {panelState ? (
              <div
                ref={content}
                className="flex min-h-0 flex-1 flex-col overflow-auto"
              >
                {panelState}
              </div>
            ) : (
              <ContextMenu.Root
                onOpenChange={(open, details) => {
                  if (!open) return
                  const target = details.event.target
                  if (
                    !(target instanceof Element) ||
                    target.closest("input,textarea,thead,footer,[role=menu]")
                  ) {
                    details.cancel()
                    return
                  }
                  // 表格和网格均使用条目 ID，分页、排序后仍指向实际点击的文件。
                  const id =
                    target.closest<HTMLElement>("[data-row-id]")?.dataset.rowId
                  if (
                    id
                      ? !records.some((record) => record.id === id)
                      : view === "trash" || loading
                  ) {
                    details.cancel()
                    return
                  }
                  setContextId(id ?? null)
                }}
              >
                <ContextMenu.Trigger
                  ref={content}
                  className="flex min-h-0 min-w-0 flex-1 flex-col"
                >
                  <RecordsGrid
                    viewMode={layout}
                    records={records}
                    firstRow={
                      layout === ASSET_LAYOUT.LIST &&
                      folderEditor && (
                        <tr className="border-b border-border/60 bg-muted/40">
                          <td />
                          <td
                            colSpan={columns.length - 1}
                            className="px-2 py-2"
                          >
                            <div className="flex min-w-0 items-start gap-3">
                              <div className="flex h-8 items-center">
                                <FolderGlyph />
                              </div>
                              {folderEditor}
                            </div>
                          </td>
                        </tr>
                      )
                    }
                    loading={loading}
                    fillHeight
                    autoPageSize={false}
                    server={{
                      total: result.total,
                      pagination: result.pagination,
                      onPaginationChange: (next) => {
                        result.setPagination(next)
                        clearSelection()
                        setRenaming(null)
                      },
                      sorting: headerSort,
                      onSortingChange: (next) => {
                        // 表头清除降序时切到升序，避免重新落入视图默认的降序。
                        const value =
                          typeof next === "function" ? next(headerSort) : next
                        setSorting(
                          value.length
                            ? value
                            : headerSort.map((item) => ({
                                ...item,
                                desc: false,
                              }))
                        )
                        clearSelection()
                      },
                    }}
                    columns={columns}
                    empty={empty}
                  >
                    {layout === ASSET_LAYOUT.GRID ? (
                      loading || records.length || folderEditor ? (
                        <div
                          className="grid shrink-0 grid-cols-[repeat(auto-fill,minmax(min(100%,10rem),1fr))] gap-3 p-3 sm:grid-cols-[repeat(auto-fill,minmax(11.25rem,1fr))] sm:gap-4 sm:p-4"
                          role="list"
                          aria-label="文件网格"
                        >
                          {folderEditor && (
                            <Card
                              role="listitem"
                              size="sm"
                              className="relative min-w-0 bg-muted/40 ring-foreground/30"
                            >
                              <CardContent>
                                <div className="flex h-40 items-center justify-center">
                                  <FolderGlyph large />
                                </div>
                              </CardContent>
                              <CardFooter className="min-w-0 flex-1 bg-card">
                                {folderEditor}
                              </CardFooter>
                            </Card>
                          )}
                          {loading
                            ? Array.from(
                                {
                                  length: Math.min(
                                    result.pagination.pageSize,
                                    10
                                  ),
                                },
                                (_, index) => (
                                  <Skeleton key={index} className="h-64" />
                                )
                              )
                            : records.map((entry) => (
                                <AssetTile
                                  key={entry.id}
                                  entry={entry}
                                  name={nameFor(entry, true)}
                                  actions={actionsFor(entry)}
                                  checked={selectedKeys.includes(entry.id)}
                                  selecting={selected.length > 0}
                                  onSelect={toggleSelected}
                                  onDownload={
                                    view === "trash" ? undefined : downloadEntry
                                  }
                                />
                              ))}
                        </div>
                      ) : (
                        empty
                      )
                    ) : undefined}
                  </RecordsGrid>
                </ContextMenu.Trigger>
                {contextEntry ? (
                  actionsFor(contextEntry, true)
                ) : (
                  <DropdownMenuContent className="w-40" finalFocus={false}>
                    <DropdownMenuItem disabled={creating} onClick={newFolder}>
                      <FolderPlusIcon aria-hidden="true" />
                      新建文件夹
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => openUpload()}>
                      <UploadIcon aria-hidden="true" />
                      上传
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                )}
              </ContextMenu.Root>
            )}
          </div>
        )}
      </WorkbenchScreen>
      {editingView && (
        <AssetViewDialog
          view={editingView === "new" ? undefined : editingView}
          onClose={() => setEditingView(null)}
        />
      )}
      {deletingView && (
        <DeleteConfirm
          open
          onOpenChange={(open) => {
            if (!open) setDeletingView(null)
          }}
          title={`删除视图“${deletingView.name}”？`}
          description="文件会保留。"
          onConfirm={async () => {
            await deleteAssetView(deletingView)
            if (savedView?.id === deletingView.id)
              navigate(
                "all",
                null,
                overview.views.find((record) => record.id !== deletingView.id)
                  ?.id ?? "files"
              )
            return true
          }}
        />
      )}
      {configuring && (
        <ConnectionDialog
          source={configuring === "new" ? undefined : configuring}
          onClose={() => setConfiguring(null)}
        />
      )}
      {upload && (
        <UploadDialog
          connectionId={uploadTarget?.id ?? "all"}
          parentId={view === "files" ? parentId : null}
          initialFiles={upload.files}
          onClose={() => setUpload(null)}
          onQueued={() => setTransfersOpen(true)}
        />
      )}
      {action && (
        <AssetActionDialog
          action={action}
          data={data}
          connectionId={connectionId}
          parentId={parentId}
          onClose={() => {
            setAction(null)
            clearSelection()
          }}
        />
      )}
      {deleteIds && (
        <AssetDeleteDialog
          ids={deleteIds}
          onClose={() => {
            setDeleteIds(null)
            clearSelection()
          }}
        />
      )}
      {detail && (
        <AssetDetails
          entry={detail}
          data={data}
          onClose={() => setDetailId(null)}
          onLocate={locate}
          onDownload={downloadEntry}
        />
      )}
      {(unlockPurpose || lockedPreview) && (
        <UnlockDialog
          title={
            unlockPurpose?.kind === "unlock"
              ? `解除锁定：${unlockPurpose.target.name}`
              : "解锁文件"
          }
          onUnlock={unlockAssets}
          onClose={() => {
            const purpose = unlockPurpose
            setUnlockPurpose(null)
            if (purpose?.kind === "download") download(purpose.asset)
            if (purpose?.kind === "unlock") applyLock(purpose.target, false)
          }}
          onCancel={() => {
            setUnlockPurpose(null)
            if (lockedPreview) {
              const next = new URLSearchParams(params)
              next.delete("file")
              setParams(next, { replace: true })
            }
          }}
        />
      )}
      {previewFile && !lockedPreview && (
        <AssetPreview
          key={`${previewFile.id}:${previewFile.name}:${previewFile.type}`}
          asset={previewFile}
          files={records.filter(
            (entry) =>
              entry.kind === "file" &&
              view !== "trash" &&
              (unlocked || !isEntryLocked(entry))
          )}
          onChange={(id) => {
            const next = new URLSearchParams(params)
            next.set("file", id)
            setParams(next, { replace: true })
          }}
          onClose={() => {
            const next = new URLSearchParams(params)
            next.delete("file")
            setParams(next, { replace: true })
          }}
          onDownload={downloadEntry}
        />
      )}
    </AssetCellContext>
  )
}
