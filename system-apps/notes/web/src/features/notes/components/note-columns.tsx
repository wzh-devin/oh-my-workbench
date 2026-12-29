import { Link } from "react-router"
import { FileTextIcon, LockIcon, PencilIcon, StarIcon } from "lucide-react"
import { formatDateTime } from "@/lib/format-date-time"
import { Button } from "@/components/ui/button"
import {
  RecordHint,
  type RecordColumn,
} from "@/features/workbench/components/records-grid"
import { isNoteLocked, type Note, type Notebook } from "../model/model"

/** 宽屏分列展示笔记信息，窄屏将元数据排在标题下方，保留编辑入口。 */
export const useNoteColumns = (
  notebooks: Notebook[],
  params: URLSearchParams,
  selectedId: string | null,
  compact: boolean,
  onOpen: (note: Note) => void
): RecordColumn<Note>[] => {
  const bookNames = new Map(notebooks.map((book) => [book.id, book.name]))
  const columns: RecordColumn<Note>[] = [
    {
      accessorKey: "title",
      header: "标题",
      size: compact ? 200 : 240,
      meta: { fillWidth: true },
      cell: ({ row }) => {
        const note = row.original
        const next = new URLSearchParams(params)
        next.set("note", note.id)
        return (
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex min-w-0 items-center gap-2">
              <FileTextIcon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground transition-colors group-hover/entry:text-foreground group-focus-within/entry:text-foreground motion-reduce:transition-none"
              />
              <Link
                to={"?" + next}
                data-note-id={note.id}
                title={note.title}
                aria-current={selectedId === note.id ? "location" : undefined}
                className="min-w-0 truncate text-sm font-normal underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                onClick={(event) => {
                  if (
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return
                  event.preventDefault()
                  onOpen(note)
                }}
              >
                {note.title}
              </Link>
              {isNoteLocked(note) && (
                <LockIcon
                  aria-label="加锁"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              )}
              {note.favorite && (
                <StarIcon
                  aria-label="已收藏"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              )}
            </div>
            {compact && (
              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">
                  {[
                    bookNames.get(note.notebookId ?? "") ?? "未分类",
                    ...note.tags,
                  ].join(" · ")}
                </span>
                {note.tags.length > 0 && (
                  <RecordHint label={`查看全部标签：${note.title}`}>
                    {note.tags.join("、")}
                  </RecordHint>
                )}
                <span className="shrink-0 tabular-nums">
                  {formatDateTime(note.updatedAt)}
                </span>
              </div>
            )}
          </div>
        )
      },
    },
    {
      accessorKey: "notebookId",
      header: "笔记本",
      size: 120,
      cell: ({ row }) => (
        <span className="block truncate text-xs text-muted-foreground">
          {bookNames.get(row.original.notebookId ?? "") ?? "未分类"}
        </span>
      ),
    },
    {
      accessorKey: "tags",
      header: "标签",
      size: 160,
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-1">
          <span className="truncate text-xs text-muted-foreground">
            {row.original.tags.join("、") || "—"}
          </span>
          {row.original.tags.length > 1 && (
            <RecordHint label={`查看全部标签：${row.original.title}`}>
              {row.original.tags.join("、")}
            </RecordHint>
          )}
        </div>
      ),
    },
    { accessorKey: "updatedAt", header: "更新时间", dataType: "datetime" },
    {
      id: "actions",
      header: () => <span className="sr-only">操作</span>,
      size: 56,
      meta: { align: "center" },
      cell: ({ row }) => (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground [@media(hover:hover)]:opacity-0 group-hover/entry:opacity-100 group-focus-within/entry:opacity-100 group-focus-within/entry:transition-none motion-reduce:transition-none"
          aria-label={`编辑笔记：${row.original.title}`}
          onClick={() => onOpen(row.original)}
        >
          <PencilIcon aria-hidden />
        </Button>
      ),
    },
  ]
  return compact
    ? columns.filter(
        (column) =>
          column.id === "actions" ||
          ("accessorKey" in column && column.accessorKey === "title")
      )
    : columns
}
