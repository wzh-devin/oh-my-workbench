import {
  RECORD_SELECTION_WIDTH,
  SelectionCount,
  useRecordSelection,
} from "@workbench/ui/use-record-selection"
import { Checkbox } from "@/components/ui/checkbox"
import { useViewMotion } from "@workbench/ui/use-view-motion"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useBlocker, useSearchParams } from "react-router"
import { format } from "date-fns"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  BookOpenIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  DownloadIcon,
  StarIcon,
  ArchiveRestoreIcon,
  HistoryIcon,
  LockIcon,
  LockOpenIcon,
  Maximize2Icon,
  Minimize2Icon,
  MoreHorizontalIcon,
  PlusIcon,
  PencilIcon,
  Trash2Icon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
  UploadIcon,
} from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import {
  WorkbenchNavigation,
  EmptyState,
} from "@/features/workbench/components/components"
import { DeleteConfirm } from "@/features/workbench/components/dialogs"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { RecordsGrid } from "@/features/workbench/components/records-grid"
import type { PaginationState } from "@tanstack/react-table"
import { ButtonGroup } from "@/components/ui/button-group"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { DatePicker } from "@/components/shared/date-picker"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog"
import { RuleFilters } from "@workbench/rules-react"
import { createFilterQuery } from "@workbench/rules-react/query"
import { noteApi } from "../api/api"
import { noteFields, noteRule, noteViewRequiresUnlock } from "../model/filters"
import {
  downloadNote,
  isNoteLocked,
  type Draft,
  type Note,
  type Notebook,
  type NoteView,
  type Scope,
} from "../model/model"
import { useNoteEditor } from "../hooks/use-note-editor"
import { useNotesData } from "../hooks/use-notes-data"
import { MarkdownEditor } from "./editor/markdown-editor"
import { NoteViewDialog, NoteViewIcon } from "./note-view-dialog"
import { NoteMetadata } from "./note-metadata"
import { useNoteColumns } from "./note-columns"
import {
  ConflictDialog,
  CreateLockedNoteDialog,
  NotebookDialog,
  RevisionsDialog,
  UnlockDialog,
} from "./note-dialogs"

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const WORKSPACE_SWAP = { duration: 0.15, ease: REVEAL_EASE }

const shellNote = (id: string): Note => ({
  id,
  title: "笔记",
  notebookId: null,
  tags: [],
  requiresUnlock: false,
  notebookLocked: false,
  favorite: false,
  diaryDate: null,
  version: 1,
  createdAt: "",
  updatedAt: "",
  deletedAt: null,
})

/** 在笔记分页列表和编辑器之间切换，返回列表时恢复当前页和焦点。 */
export function Notes() {
  const [params, setParams] = useSearchParams()
  const viewId = params.get("view") ?? ""
  const [editingView, setEditingView] = useState<NoteView | "new" | null>(null)
  const [deletingView, setDeletingView] = useState<NoteView | null>(null)
  const routeScope: Scope = ["favorite", "locked", "trash"].includes(
    params.get("scope") ?? ""
  )
    ? (params.get("scope") as Scope)
    : "all"
  const notebookId = params.get("notebook") ?? ""
  const noteId = params.get("note")
  const previousNoteId = useRef(noteId)
  const returnFocusId = useRef<string | null>(null)
  const focusRestored = useRef(false)
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 15,
  })
  // shortcut: 详情前后篇仅遍历当前页，需要跨页阅读时再扩展保存保护和分页加载。
  const pageNum = pagination.pageIndex + 1
  const [search, setSearch] = useState("")
  const [compact, setCompact] = useState(false)
  /** 根据列表可用宽度收起次要列，侧栏展开和收起时同步调整。 */
  const measureList = useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      // 内容列最小宽度合计 744px，另计选择列，工具栏的左右留白为滚动条预留空间。
      setCompact(entry.contentRect.width < 744 + RECORD_SELECTION_WIDTH)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  /** 输入和清空搜索词都从第一页开始。 */
  const updateSearch = (value: string) => {
    setSearch(value)
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }
  const [filters, setFilters] = useState(() => createFilterQuery())
  const [transitioning, setTransitioning] = useState(false)
  const [pendingCreate, setPendingCreate] = useState<Draft | null>(null)
  const [bookDialog, setBookDialog] = useState<Notebook | "new" | null>(null)
  const diaryDateId = useId()
  const [unlockOpen, setUnlockOpen] = useState(
    params.get("action") === "unlock"
  )
  const [unlockPurpose, setUnlockPurpose] = useState<
    | "read"
    | "export"
    | "selection"
    | { protectionTarget: string }
    | { notebook: Notebook }
  >("read")
  const [historyOpen, setHistoryOpen] = useState(false)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [confirm, setConfirm] = useState<
    "delete" | "purge" | "book" | "export" | null
  >(null)
  const [busy, setBusy] = useState(false)
  const upload = useRef<HTMLInputElement>(null)
  const editorTextareaRef = useRef<HTMLTextAreaElement>(null)
  const activeParams = useRef(params)
  useEffect(() => {
    activeParams.current = params
  }, [params])
  const compiled = useMemo(() => {
    try {
      return { rule: noteRule(filters), error: null }
    } catch (error) {
      return {
        rule: undefined,
        error: error instanceof Error ? error.message : "筛选条件无效",
      }
    }
  }, [filters])
  const data = useNotesData(
    {
      pageNum,
      pageSize: pagination.pageSize,
      scope: routeScope,
      viewId,
      notebookId,
      search,
      filterQuery: compiled.rule,
    },
    compiled.error
  )
  const savedView = data.views.find((view) =>
    viewId
      ? view.id === viewId
      : !notebookId &&
        ["favorite", "locked"].includes(routeScope) &&
        view.builtinKey === routeScope
  )
  const scope = savedView?.scope ?? routeScope
  const currentView = savedView
  const listSurface = useViewMotion(
    JSON.stringify([scope, viewId, notebookId]),
    data.pageStatus === "loading"
  )
  const selectedBook = data.notebooks.find((book) => book.id === notebookId)
  const createsLocked =
    !!selectedBook?.requiresUnlock ||
    scope === "locked" ||
    (!!savedView && noteViewRequiresUnlock(savedView.filterQuery.root))
  const onSaved = (note: Note, previous: Note | null) => {
    data.remember(note)
    if (!previous) data.refresh()
    const next = new URLSearchParams(activeParams.current)
    if (next.get("note") !== note.id) {
      next.set("note", note.id)
      setParams(next, { replace: true })
    }
  }
  const editor = useNoteEditor(onSaved)
  const { open, getSelectedId, getSource, conceal, clear } = editor
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (editor.hasUnsaved()) return true
    if (currentLocation.pathname !== nextLocation.pathname) return false
    // 快速后退可能合并URL渲染；在导航边界收起已保存详情，不能依赖中间render。
    if (
      !new URLSearchParams(nextLocation.search).has("note") &&
      getSelectedId()
    ) {
      returnFocusId.current = getSelectedId()
      focusRestored.current = false
      clear()
    }
    return false
  })
  const selected = editor.source ?? editor.selected
  // 草稿所选笔记本加锁时由笔记本统一保护，单篇锁开关不可单独解除。
  const draftBookLocked = !!data.notebooks.find(
    (book) => book.id === editor.draft?.notebookId
  )?.requiresUnlock
  const readOnly = !!selected?.deletedAt
  const hasEditor = !!editor.draft || (!!editor.selected && !editor.concealed)
  const onLocked = useCallback(() => {
    conceal()
    setHistoryOpen(false)
    setUnlockOpen(true)
  }, [conceal, setHistoryOpen, setUnlockOpen])
  useEffect(() => {
    // 浏览器后退与页面返回共用列表状态；未保存的导航由 blocker 先拦截。
    const previous = previousNoteId.current
    previousNoteId.current = noteId
    if (previous && !noteId) {
      returnFocusId.current = getSelectedId() ?? previous
      focusRestored.current = false
      clear()
    }
  }, [noteId, clear, getSelectedId])
  useEffect(() => {
    if (
      hasEditor ||
      data.pageStatus !== "ready" ||
      !returnFocusId.current ||
      focusRestored.current
    )
      return
    const frame = requestAnimationFrame(() => {
      const target =
        document.querySelector<HTMLAnchorElement>(
          `[data-note-id="${returnFocusId.current}"]`
        ) ?? document.querySelector<HTMLInputElement>('[aria-label="搜索笔记"]')
      target?.focus()
      focusRestored.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [hasEditor, data.pageStatus, data.records])
  useEffect(() => {
    if (!noteId || getSelectedId() === noteId) return
    if (!/^[1-9]\d*$/.test(noteId)) {
      toast.error("笔记不存在", { id: "note-read" })
      return
    }
    void open(shellNote(noteId))
  }, [noteId, open, getSelectedId])

  useEffect(() => {
    if (!fullscreen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (document.querySelector('[role="dialog"], [role="listbox"]')) return
      setFullscreen(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [fullscreen])

  const promptedNote = useRef<string | null>(null)
  useEffect(() => {
    if (!editor.selected) {
      promptedNote.current = null
      return
    }
    if (editor.concealed && promptedNote.current !== editor.selected.id) {
      promptedNote.current = editor.selected.id
      setUnlockOpen(true)
    }
  }, [editor.selected, editor.concealed])

  /** 新建模板只生成标准 Markdown；笔记本和加锁属性仍独立保存。 */
  const create = async (
    kind: "blank" | "diary" | "locked" | "credential",
    imported?: { title: string; markdown: string }
  ) => {
    const date = format(new Date(), "yyyy-MM-dd")
    const draft: Draft = {
      title: imported?.title ?? (kind === "diary" ? date : ""),
      markdown:
        imported?.markdown ??
        (kind === "diary"
          ? "## 今日记录\n\n"
          : kind === "credential"
            ? "## 服务\n\n- 地址：\n- 账号：\n\n## 密钥\n\n```text\n\n```\n"
            : ""),
      notebookId: selectedBook?.id ?? null,
      tags: [],
      favorite: false,
      requiresUnlock: createsLocked || kind !== "blank",
      diaryDate: kind === "diary" ? date : null,
      requestId: crypto.randomUUID(),
    }
    if (draft.requiresUnlock) {
      if (!(await editor.save())) return
      setPendingCreate(draft)
      return
    }
    await startDraft(draft, !!imported)
  }
  /** 创建模板先留在内存，导入才立即保存；URL不再指向上一篇。 */
  const startDraft = async (draft: Draft, persist: boolean) => {
    if (!(await editor.create(draft, persist))) return
    const next = new URLSearchParams(activeParams.current)
    next.delete("note")
    setParams(next, { replace: true })
  }
  const select = async (note: Note) => {
    if (transitioning) return
    setTransitioning(true)
    try {
      if (await editor.open(note)) {
        const next = new URLSearchParams(activeParams.current)
        next.set("note", note.id)
        setParams(next)
      }
    } finally {
      setTransitioning(false)
    }
  }
  /** Save editor changes before switching views. */
  const navigate = async (id: string) => {
    if (!(await editor.save())) return
    setFullscreen(false)
    returnFocusId.current = null
    editor.clear()
    setPagination((current) => ({ ...current, pageIndex: 0 }))
    setSearch("")
    setFilters(createFilterQuery())
    setParams(
      id.startsWith("book:")
        ? { notebook: id.slice(5) }
        : id.startsWith("view:")
          ? { view: id.slice(5) }
          : { scope: id }
    )
  }
  const back = async () => {
    if (!(await editor.save())) return
    setFullscreen(false)
    returnFocusId.current = getSelectedId()
    focusRestored.current = false
    editor.clear()
    const next = new URLSearchParams(activeParams.current)
    next.delete("note")
    setParams(next)
    data.refresh()
  }
  /** 变更操作始终等待保存并读取最新版本，不使用点击时的旧版本闭包。 */
  const runAction = async (action: "delete" | "restore" | "purge") => {
    if (!(await editor.save())) return false
    const target = getSource()
    if (!target) return false
    try {
      await editor.api.batch(action, [target])
      editor.clear()
      data.refresh()
      const next = new URLSearchParams(activeParams.current)
      next.delete("note")
      setParams(next)
      if (action === "restore") toast.success("已恢复")
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操作失败")
      if (error instanceof Error && "status" in error && error.status === 423)
        onLocked()
      return false
    }
  }
  const showHistory = async () => {
    if (await editor.save()) setHistoryOpen(true)
  }
  const exportNote = async () => {
    if (!(await editor.save())) return
    const target = getSource()
    if (!target) return
    try {
      const note = await editor.api.detail(target.id)
      downloadNote(note.title, note.markdown)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败")
      if (error instanceof Error && "status" in error && error.status === 423)
        onLocked()
    }
  }
  const sections = [
    {
      id: "notes",
      title: "视图",
      action: (
        <div className="flex items-center gap-1">
          {data.booksStatus === "loading" && (
            <Skeleton
              role="status"
              className="size-4"
              aria-label="正在读取视图"
            />
          )}
          {data.booksStatus === "error" && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="重试读取视图"
              onClick={data.refreshBooks}
            >
              <RefreshCwIcon aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="新建视图"
            onClick={() => setEditingView("new")}
          >
            <PlusIcon aria-hidden />
          </Button>
        </div>
      ),
      items: [
        { id: "all", label: "全部笔记", icon: <FileTextIcon aria-hidden /> },
        ...data.views.map((view) => ({
          id: "view:" + view.id,
          label: view.name,
          icon: <NoteViewIcon name={view.icon} />,
        })),
      ],
    },
    {
      id: "notebooks",
      title: "笔记本",
      action: (
        <div className="flex items-center gap-1">
          {data.booksStatus === "loading" && (
            <Skeleton
              role="status"
              className="size-4"
              aria-label="正在读取笔记本"
            />
          )}
          {data.booksStatus === "error" && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="重试读取笔记本"
              onClick={data.refreshBooks}
            >
              <RefreshCwIcon aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="新建笔记本"
            onClick={() => setBookDialog("new")}
          >
            <PlusIcon aria-hidden />
          </Button>
        </div>
      ),
      items: data.notebooks.map((book) => ({
        id: "book:" + book.id,
        label: book.name,
        icon: book.requiresUnlock ? (
          <LockIcon aria-label="已加锁" />
        ) : (
          <BookOpenIcon aria-hidden />
        ),
      })),
    },
    {
      id: "management",
      title: "管理",
      items: [
        { id: "trash", label: "回收站", icon: <Trash2Icon aria-hidden /> },
      ],
    },
  ]
  const title =
    selectedBook?.name ??
    savedView?.name ??
    (notebookId === "unfiled"
      ? "未分类"
      : scope === "favorite"
        ? "收藏"
        : scope === "locked"
          ? "加锁"
          : scope === "trash"
            ? "回收站"
            : "全部笔记")
  const index = data.records.findIndex((note) => note.id === selected?.id)
  const empty = (
    <EmptyState
      title={
        data.pageStatus === "error"
          ? "读取笔记失败"
          : search || filters.rules.length
            ? "没有匹配的笔记"
            : scope === "trash"
              ? "回收站为空"
              : "暂无笔记"
      }
      action={
        data.pageStatus === "error"
          ? compiled.error
            ? "清除筛选"
            : "重试"
          : search || filters.rules.length
            ? "清除筛选"
            : scope === "trash"
              ? "全部笔记"
              : scope === "locked"
                ? "新建加锁笔记"
                : "新建笔记"
      }
      onAction={
        data.pageStatus === "error" && !compiled.error
          ? data.refresh
          : search || filters.rules.length || compiled.error
            ? () => {
                setSearch("")
                setFilters(createFilterQuery())
              }
            : scope === "trash"
              ? () => void navigate("all")
              : () => void create(createsLocked ? "locked" : "blank")
      }
    />
  )
  const status =
    editor.status === "saving"
      ? "正在保存"
      : editor.status === "conflict"
        ? "版本冲突"
        : editor.status === "error" && editor.draft
          ? "保存失败"
          : editor.dirty
            ? "未保存"
            : editor.source
              ? "已保存"
              : ""
  const selection = useRecordSelection(
    data.pageStatus === "ready" && !hasEditor ? data.records : [],
    Checkbox,
    (note) => note.title
  )
  const [trashTargets, setTrashTargets] = useState<Note[]>([])
  /** 受保护的笔记先验证身份，删除仍须在独立的确认框中提交。 */
  const changeSelectedNotes = async () => {
    if (selection.selected.some(isNoteLocked) && !editor.isUnlocked()) {
      setUnlockPurpose("selection")
      setUnlockOpen(true)
      return
    }
    if (scope !== "trash") {
      setTrashTargets(selection.selected)
      return
    }
    setBusy(true)
    try {
      await editor.api.batch("restore", selection.selected)
      data.refresh()
      toast.success("已恢复所选笔记")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "恢复失败")
    } finally {
      setBusy(false)
    }
  }
  const columns = useNoteColumns(
    data.notebooks,
    params,
    selected?.id ?? null,
    compact,
    (note) => void select(note)
  )
  /** 切换笔记本锁；解除时沿用编辑器访问上下文的验证结果，未验证则先弹出解锁。 */
  const lockNotebook = async (book: Notebook, locked: boolean) => {
    if (!locked && !editor.isUnlocked()) {
      setUnlockPurpose({ notebook: book })
      setUnlockOpen(true)
      return
    }
    if (!(await editor.save())) return
    try {
      await editor.api.lockNotebook(book, locked)
      data.refreshBooks()
      data.refresh()
      toast.success(locked ? "笔记本已加锁" : "已解除笔记本锁")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操作失败")
      if (error instanceof Error && "status" in error && error.status === 423) {
        setUnlockPurpose({ notebook: book })
        setUnlockOpen(true)
      }
    }
  }
  const afterUnlock = async () => {
    if (unlockPurpose === "export") await exportNote()
    else if (unlockPurpose === "selection") await changeSelectedNotes()
    else if (typeof unlockPurpose === "object" && "notebook" in unlockPurpose)
      await lockNotebook(unlockPurpose.notebook, false)
    else if (
      typeof unlockPurpose === "object" &&
      "protectionTarget" in unlockPurpose &&
      editor.getDraft()?.requestId === unlockPurpose.protectionTarget
    )
      editor.change({ requiresUnlock: true })
  }
  const unlockDialog = unlockOpen ? (
    <UnlockDialog
      title={
        typeof unlockPurpose === "object" && "notebook" in unlockPurpose
          ? "解除笔记本锁"
          : undefined
      }
      onCancel={() => {
        setUnlockOpen(false)
        setUnlockPurpose("read")
        if (unlockPurpose === "read" && !hasEditor) void back()
      }}
      onClose={() => {
        setUnlockOpen(false)
        setUnlockPurpose("read")
      }}
      onUnlock={async () => {
        await editor.unlock()
        await afterUnlock()
      }}
    />
  ) : null
  return (
    <>
      <WorkbenchNavigation
        title="记事本"
        sections={sections}
        activeItem={
          notebookId
            ? "book:" + notebookId
            : currentView
              ? "view:" + currentView.id
              : scope
        }
        onItemChange={(id) => void navigate(id)}
      />
      <section
        aria-label="记事本"
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <header className="flex h-(--header-height) min-w-0 shrink-0 items-center gap-2 border-b px-3">
          <SidebarTrigger type="button" aria-label="切换记事本侧栏" />
          <h1
            className="min-w-0 flex-1 truncate text-sm font-medium tracking-tight"
            title={title}
          >
            {title}
          </h1>
          {selectedBook && (!hasEditor || unlockOpen) && (
            <>
              <Button
                type="button"
                size="sm"
                variant={selectedBook.requiresUnlock ? "secondary" : "outline"}
                aria-pressed={selectedBook.requiresUnlock}
                title={
                  selectedBook.requiresUnlock
                    ? "点击解除笔记本锁"
                    : "加锁此笔记本下的全部笔记"
                }
                onClick={() =>
                  void lockNotebook(selectedBook, !selectedBook.requiresUnlock)
                }
              >
                {selectedBook.requiresUnlock ? (
                  <LockIcon className="size-3.5" aria-hidden="true" />
                ) : (
                  <LockOpenIcon className="size-3.5" aria-hidden="true" />
                )}
                <span className="sr-only sm:not-sr-only">
                  {selectedBook.requiresUnlock ? "已加锁" : "加锁笔记本"}
                </span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="笔记本操作"
                    >
                      <MoreHorizontalIcon aria-hidden="true" />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setBookDialog(selectedBook)}>
                    重命名笔记本
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setConfirm("book")}
                  >
                    删除笔记本
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
          {currentView && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="更多视图操作"
                    title="更多操作"
                    disabled={data.booksStatus !== "ready"}
                  >
                    <MoreHorizontalIcon aria-hidden />
                  </Button>
                }
              />
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setEditingView(currentView)}>
                  <PencilIcon aria-hidden />
                  编辑视图
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  disabled={data.views.length <= 1}
                  onClick={() => setDeletingView(currentView)}
                >
                  <Trash2Icon aria-hidden />
                  {data.views.length <= 1 ? "至少保留一个视图" : "删除视图"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => upload.current?.click()}
          >
            <UploadIcon aria-hidden />
            <span className="sr-only sm:not-sr-only">导入</span>
          </Button>
          <ButtonGroup>
            <Button
              type="button"
              size="sm"
              onClick={() => void create(createsLocked ? "locked" : "blank")}
            >
              <PlusIcon aria-hidden />
              <span className="sr-only sm:not-sr-only">新建笔记</span>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    aria-label="选择笔记模板"
                  >
                    <ChevronDownIcon aria-hidden />
                  </Button>
                }
              />
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => void create("blank")}>
                  空白笔记
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void create("diary")}>
                  日记
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void create("locked")}>
                  加锁笔记
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void create("credential")}>
                  凭证记录
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
        </header>
        <input
          type="file"
          ref={upload}
          accept=".md,text/markdown"
          aria-label="导入 Markdown"
          className="hidden"
          onChange={async (event) => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (!file) return
            if (
              !file.name.toLowerCase().endsWith(".md") ||
              file.size > 1_048_576
            ) {
              toast.error("请选择不超过 1 MiB 的 Markdown 文件")
              return
            }
            try {
              const markdown = new TextDecoder("utf-8", { fatal: true }).decode(
                await file.arrayBuffer()
              )
              await create("blank", { title: file.name.slice(0, -3), markdown })
            } catch {
              toast.error("无法读取 UTF-8 Markdown 文件")
            }
          }}
        />
        {(() => {
          const editorWorkspace = (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                <div className="flex min-w-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={transitioning}
                    onClick={() => void back()}
                  >
                    <ArrowLeftIcon aria-hidden="true" />
                    列表
                  </Button>
                  <div className="mx-0.5 h-4 w-px bg-border" />
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="当前页上一篇"
                    disabled={
                      index <= 0 || transitioning || data.pageStatus !== "ready"
                    }
                    onClick={() => void select(data.records[index - 1])}
                  >
                    <ChevronLeftIcon aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="当前页下一篇"
                    disabled={
                      index < 0 ||
                      index >= data.records.length - 1 ||
                      transitioning ||
                      data.pageStatus !== "ready"
                    }
                    onClick={() => void select(data.records[index + 1])}
                  >
                    <ChevronRightIcon aria-hidden="true" />
                  </Button>
                  <AnimatePresence mode="wait" initial={false}>
                    {status && (
                      <motion.span
                        key={status}
                        role="status"
                        aria-live="polite"
                        initial={{ opacity: 0, y: 2 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -2 }}
                        transition={WORKSPACE_SWAP}
                        className="ml-1 truncate text-xs text-muted-foreground"
                      >
                        {status}
                      </motion.span>
                    )}
                  </AnimatePresence>
                  {editor.status === "error" && editor.draft && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void editor.save()}
                    >
                      重试
                    </Button>
                  )}
                  {editor.status === "conflict" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setConflictOpen(true)}
                    >
                      比较
                    </Button>
                  )}
                </div>

                <div className="ml-auto flex shrink-0 items-center gap-1">
                  {editor.draft &&
                    !editor.concealed &&
                    editor.draft.diaryDate !== null && (
                      <DatePicker
                        id={diaryDateId}
                        label="日记日期"
                        compact
                        value={editor.draft.diaryDate}
                        disabled={readOnly || transitioning}
                        onChange={(value) =>
                          editor.change({ diaryDate: value || null })
                        }
                      />
                    )}
                  {editor.draft &&
                    !editor.concealed &&
                    !readOnly &&
                    draftBookLocked && (
                      <Badge variant="warning-light" className="gap-1">
                        <LockIcon className="size-3" aria-hidden="true" />
                        <span>笔记本已加锁</span>
                      </Badge>
                    )}
                  {editor.draft &&
                    !editor.concealed &&
                    !readOnly &&
                    !draftBookLocked && (
                      <Button
                        type="button"
                        size="sm"
                        variant={
                          editor.draft.requiresUnlock ? "secondary" : "ghost"
                        }
                        aria-label={
                          editor.draft.requiresUnlock
                            ? "取消笔记加锁"
                            : "加锁笔记"
                        }
                        aria-pressed={editor.draft.requiresUnlock}
                        title={
                          editor.draft.requiresUnlock
                            ? "取消笔记加锁"
                            : "加锁笔记"
                        }
                        disabled={
                          transitioning ||
                          editor.status === "saving" ||
                          editor.status === "conflict"
                        }
                        onClick={() => {
                          const draft = editor.getDraft()
                          if (!draft) return
                          if (!draft.requiresUnlock && !editor.isUnlocked()) {
                            setUnlockPurpose({
                              protectionTarget: draft.requestId,
                            })
                            setUnlockOpen(true)
                          } else
                            editor.change({
                              requiresUnlock: !draft.requiresUnlock,
                            })
                        }}
                      >
                        {editor.draft.requiresUnlock ? (
                          <LockIcon aria-hidden="true" />
                        ) : (
                          <LockOpenIcon aria-hidden="true" />
                        )}
                        {editor.draft.requiresUnlock
                          ? editor.source?.requiresUnlock
                            ? "已加锁"
                            : "待加锁"
                          : editor.source?.requiresUnlock
                            ? "待取消加锁"
                            : "加锁"}
                      </Button>
                    )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={fullscreen ? "退出全屏" : "全屏编辑"}
                    aria-pressed={fullscreen}
                    title={fullscreen ? "退出全屏 (Esc)" : "全屏编辑"}
                    onClick={() => setFullscreen((current) => !current)}
                  >
                    {fullscreen ? (
                      <Minimize2Icon aria-hidden="true" />
                    ) : (
                      <Maximize2Icon aria-hidden="true" />
                    )}
                    <span className="sr-only sm:not-sr-only">
                      {fullscreen ? "退出全屏" : "全屏"}
                    </span>
                  </Button>
                  {editor.draft && !editor.concealed && (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label="笔记操作"
                          >
                            <MoreHorizontalIcon aria-hidden="true" />
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="end" className="w-max">
                        {!readOnly && (
                          <>
                            <DropdownMenuItem
                              onClick={() =>
                                editor.change({
                                  favorite: !editor.draft?.favorite,
                                })
                              }
                            >
                              <StarIcon aria-hidden="true" />
                              {editor.draft.favorite ? "取消收藏" : "收藏"}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={!editor.source}
                              onClick={() => void showHistory()}
                            >
                              <HistoryIcon aria-hidden="true" />
                              历史版本
                            </DropdownMenuItem>
                          </>
                        )}
                        <DropdownMenuItem
                          disabled={!editor.source}
                          onClick={() =>
                            editor.draft?.requiresUnlock
                              ? setConfirm("export")
                              : void exportNote()
                          }
                        >
                          <DownloadIcon aria-hidden="true" />
                          导出 Markdown
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {readOnly ? (
                          <>
                            <DropdownMenuItem
                              onClick={() => void runAction("restore")}
                            >
                              <ArchiveRestoreIcon aria-hidden="true" />
                              恢复笔记
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => setConfirm("purge")}
                            >
                              <Trash2Icon aria-hidden="true" />
                              彻底删除
                            </DropdownMenuItem>
                          </>
                        ) : (
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={!editor.source}
                            onClick={() => setConfirm("delete")}
                          >
                            <Trash2Icon aria-hidden="true" />
                            移入回收站
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </div>

              <div className="@container/note-detail flex min-h-0 min-w-0 flex-1 flex-col">
                <AnimatePresence mode="wait" initial={false}>
                  {editor.status === "loading" ? (
                    <motion.div
                      key="loading"
                      role="status"
                      aria-label="正在读取笔记"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={WORKSPACE_SWAP}
                      className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 px-6 py-6"
                    >
                      <Skeleton className="h-9 w-1/2" />
                      <Skeleton className="h-6 w-1/3" />
                      <Skeleton className="min-h-0 flex-1" />
                    </motion.div>
                  ) : editor.concealed ? (
                    <motion.div
                      key="concealed"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={WORKSPACE_SWAP}
                      className="flex flex-1 items-center justify-center p-6"
                    >
                      <EmptyState
                        icon={LockIcon}
                        title="笔记已加锁"
                        action="解锁"
                        onAction={() => setUnlockOpen(true)}
                      />
                    </motion.div>
                  ) : editor.draft ? (
                    <motion.div
                      key={editor.draft.requestId}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={WORKSPACE_SWAP}
                      className="flex min-h-0 min-w-0 flex-1 flex-col"
                    >
                      <div className="shrink-0 px-6 pt-5 pb-3">
                        <NoteMetadata
                          draft={editor.draft}
                          notebooks={data.notebooks}
                          readOnly={readOnly}
                          onChange={editor.change}
                          onComposition={editor.composition}
                          onTitleEnter={() =>
                            editorTextareaRef.current?.focus()
                          }
                        />
                      </div>
                      <div className="flex min-h-0 min-w-0 flex-1 flex-col px-4 pb-4">
                        <MarkdownEditor
                          value={editor.draft.markdown}
                          readOnly={readOnly}
                          attach={editor.attach}
                          textareaRef={editorTextareaRef}
                          onChange={(markdown) => editor.change({ markdown })}
                          onComposition={editor.composition}
                        />
                      </div>
                    </motion.div>
                  ) : editor.selected ? (
                    <motion.div
                      key="error"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={WORKSPACE_SWAP}
                      className="flex flex-1 items-center justify-center p-6"
                    >
                      <EmptyState
                        title="读取笔记失败"
                        action="重试"
                        onAction={() => {
                          if (editor.selected) void editor.open(editor.selected)
                        }}
                      />
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            </div>
          )
          return (
            <>
              {hasEditor &&
                !unlockOpen &&
                fullscreen &&
                createPortal(
                  // 全屏写作挂载到 body 以覆盖导航，后续打开的弹层仍显示在编辑器上方。
                  <div className="fixed inset-0 z-50 flex min-h-0 min-w-0 flex-col bg-background">
                    {editorWorkspace}
                  </div>,
                  document.body
                )}
              <AnimatePresence mode="wait" initial={false}>
                {hasEditor && !unlockOpen ? (
                  <motion.div
                    key="workspace"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={WORKSPACE_SWAP}
                    className="flex min-h-0 min-w-0 flex-1 flex-col"
                  >
                    {!fullscreen && editorWorkspace}
                  </motion.div>
                ) : (
                  <motion.div
                    key="list"
                    ref={listSurface}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={WORKSPACE_SWAP}
                    className="flex min-h-0 min-w-0 flex-1 flex-col"
                  >
                    <div
                      ref={measureList}
                      className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-1 sm:px-4"
                    >
                      <InputGroup className="mr-auto max-w-72">
                        <InputGroupInput
                          aria-label="搜索笔记"
                          placeholder={compact ? "搜索笔记" : "搜索标题或标签"}
                          maxLength={200}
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
                      {selection.selected.length > 0 && (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                aria-label="批量笔记操作"
                              />
                            }
                          >
                            <MoreHorizontalIcon aria-hidden="true" />
                            <SelectionCount count={selection.selected.length} />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={selection.clear}>
                              取消选择
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={busy}
                              variant={
                                scope === "trash" ? "default" : "destructive"
                              }
                              onClick={() => void changeSelectedNotes()}
                            >
                              {scope === "trash" ? (
                                <ArchiveRestoreIcon aria-hidden />
                              ) : (
                                <Trash2Icon aria-hidden />
                              )}
                              {scope === "trash"
                                ? "恢复所选笔记"
                                : "移入回收站"}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      <RuleFilters
                        fields={noteFields(data.notebooks)}
                        query={filters}
                        onQueryChange={(next) => {
                          setFilters(next)
                          setPagination((current) => ({
                            ...current,
                            pageIndex: 0,
                          }))
                        }}
                      />
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="outline"
                        aria-label="刷新笔记"
                        onClick={data.refresh}
                      >
                        <RefreshCwIcon aria-hidden="true" />
                      </Button>
                    </div>
                    {data.pageStatus === "loading" && (
                      <span role="status" className="sr-only">
                        正在读取笔记
                      </span>
                    )}
                    <RecordsGrid<Note>
                      records={data.pageStatus === "error" ? [] : data.records}
                      loading={data.pageStatus === "loading"}
                      failed={data.pageStatus === "error"}
                      columns={[selection.column, ...columns]}
                      server={{
                        total: data.total,
                        pagination,
                        onPaginationChange: setPagination,
                      }}
                      empty={empty}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )
        })()}
        {unlockDialog}
        <DeleteConfirm
          open={trashTargets.length > 0}
          title={`将所选的 ${trashTargets.length} 篇笔记移入回收站？`}
          description="可在回收站恢复这些笔记。"
          onOpenChange={(open) => {
            if (!open) setTrashTargets([])
          }}
          onConfirm={async () => {
            try {
              await editor.api.batch("delete", trashTargets)
              data.refresh()
              return true
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "移入回收站失败"
              )
              return false
            }
          }}
        />
        {editingView && (
          <NoteViewDialog
            view={editingView === "new" ? undefined : editingView}
            notebooks={data.notebooks}
            onClose={() => setEditingView(null)}
            onSaved={(view) => {
              data.rememberView(view)
              data.refreshBooks()
              void navigate("view:" + view.id)
            }}
          />
        )}
        <DeleteConfirm
          open={!!deletingView}
          onOpenChange={(open) => {
            if (!open) setDeletingView(null)
          }}
          title="删除视图"
          description="笔记仍保留。"
          onConfirm={async () => {
            if (!deletingView) return false
            try {
              await noteApi.deleteView(deletingView)
              if (currentView?.id === deletingView.id) await navigate("all")
              setDeletingView(null)
              data.refreshBooks()
              return true
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "删除视图失败"
              )
              return false
            }
          }}
        />
        {pendingCreate && (
          <CreateLockedNoteDialog
            draft={pendingCreate}
            onClose={() => setPendingCreate(null)}
            onCreate={async (title) => {
              const note = await noteApi.save(
                { ...pendingCreate, title },
                pendingCreate.requestId
              )
              setPendingCreate(null)
              returnFocusId.current = note.id
              focusRestored.current = false
              setPagination((current) => ({ ...current, pageIndex: 0 }))
              data.refresh()
            }}
          />
        )}
        {bookDialog && (
          <NotebookDialog
            source={bookDialog === "new" ? null : bookDialog}
            onClose={() => setBookDialog(null)}
            onSaved={data.refreshBooks}
          />
        )}
        {historyOpen && editor.source && !editor.concealed && (
          <RevisionsDialog
            api={editor.api}
            note={editor.source}
            onClose={() => setHistoryOpen(false)}
            onLocked={onLocked}
            onRestore={async (revision) => {
              if (!(await editor.save())) throw new Error("请先保存当前修改")
              const target = getSource()
              if (!target) return
              const saved = await editor.api.restoreRevision(target, revision)
              await editor.open(saved)
              data.remember(saved)
              toast.success("已恢复")
            }}
          />
        )}
        {conflictOpen && editor.draft && editor.remote && !editor.concealed && (
          <ConflictDialog
            draft={editor.draft}
            remote={editor.remote}
            notebooks={data.notebooks}
            onClose={() => setConflictOpen(false)}
            onRemote={editor.useRemote}
            onCopy={editor.saveCopy}
          />
        )}
        <DeleteConfirm
          open={
            confirm === "delete" || confirm === "purge" || confirm === "book"
          }
          onOpenChange={(value) => {
            if (!value) setConfirm(null)
          }}
          title={
            confirm === "book"
              ? "删除笔记本"
              : confirm === "purge"
                ? "彻底删除笔记"
                : "移入回收站"
          }
          description={
            confirm === "book"
              ? selectedBook?.requiresUnlock
                ? "其中的笔记将移至未分类，并保持加锁。"
                : "其中的笔记将移至未分类。"
              : confirm === "purge"
                ? "笔记及其历史版本将被删除。"
                : "可在回收站恢复这篇笔记。"
          }
          onConfirm={async () => {
            if (confirm !== "book")
              return runAction(confirm === "purge" ? "purge" : "delete")
            if (!selectedBook || !(await editor.save())) return false
            try {
              await noteApi.deleteNotebook(selectedBook)
              await navigate("book:unfiled")
              data.refreshBooks()
              return true
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "删除失败")
              return false
            }
          }}
        />
        <AlertDialog
          open={confirm === "export"}
          onOpenChange={(value) => {
            if (!value && !busy) setConfirm(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>导出加锁笔记</AlertDialogTitle>
              <AlertDialogDescription>
                导出文件包含明文正文。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
              <AlertDialogAction
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    setConfirm(null)
                    setUnlockPurpose("export")
                    setUnlockOpen(true)
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                导出
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <AlertDialog
          open={blocker.state === "blocked"}
          onOpenChange={(value) => {
            if (!value && !busy && blocker.state === "blocked") blocker.reset()
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>尚有未保存修改</AlertDialogTitle>
              <AlertDialogDescription>
                离开前保存，或放弃当前草稿。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>继续编辑</AlertDialogCancel>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  editor.discard()
                  if (blocker.state === "blocked") blocker.proceed()
                }}
              >
                放弃并离开
              </Button>
              <AlertDialogAction
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    if (await editor.save()) {
                      if (blocker.state === "blocked") blocker.proceed()
                    } else if (editor.concealed) {
                      if (blocker.state === "blocked") blocker.reset()
                      setUnlockOpen(true)
                    }
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                保存并离开
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
    </>
  )
}
