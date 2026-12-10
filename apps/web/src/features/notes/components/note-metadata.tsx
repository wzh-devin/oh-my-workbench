import { useRef, useState } from "react"
import { BookOpenIcon, PlusIcon, TagIcon, XIcon } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { Draft, NoteContent, Notebook } from "../model/model"

const REVEAL_EASE = [0.22, 1, 0.36, 1] as const
const TAG_TRANSITION = { duration: 0.15, ease: REVEAL_EASE }

/** 文档式标题与轻量化元信息条：回车跳转正文，标签支持胶囊增删。 */
export function NoteMetadata({
  draft,
  notebooks,
  readOnly,
  onChange,
  onComposition,
  onTitleEnter,
}: {
  draft: Draft
  notebooks: Notebook[]
  readOnly: boolean
  onChange: (changes: Partial<NoteContent>) => void
  onComposition: (active: boolean) => void
  onTitleEnter?: () => void
}) {
  const [addingTag, setAddingTag] = useState(false)
  const [tagDraft, setTagDraft] = useState("")
  const [composingTitle, setComposingTitle] = useState(false)
  const [composingTag, setComposingTag] = useState(false)
  const tagInputRef = useRef<HTMLInputElement>(null)

  const books = [
    { value: "unfiled", label: "未分类" },
    ...notebooks.map((book) => ({ value: book.id, label: book.name })),
  ]

  const commitTags = (raw: string) => {
    const incoming = raw
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean)
    if (!incoming.length) return
    const merged = [...new Set([...draft.tags, ...incoming])]
    if (merged.length !== draft.tags.length) {
      onChange({ tags: merged })
    }
  }

  const removeTag = (target: string) => {
    onChange({ tags: draft.tags.filter((item) => item !== target) })
  }

  const finishTagInput = () => {
    commitTags(tagDraft)
    setTagDraft("")
    setAddingTag(false)
  }

  return (
    <div
      role="group"
      aria-label="笔记信息"
      className="flex shrink-0 flex-col gap-2.5"
    >
      <input
        autoFocus={!readOnly && !draft.title}
        type="text"
        aria-label="笔记标题"
        placeholder="无标题笔记"
        maxLength={200}
        value={draft.title}
        readOnly={readOnly}
        className="w-full bg-transparent text-2xl font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground/50"
        onChange={(event) => onChange({ title: event.target.value })}
        onCompositionStart={() => {
          setComposingTitle(true)
          onComposition(true)
        }}
        onCompositionEnd={() => {
          setComposingTitle(false)
          onComposition(false)
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !composingTitle && !readOnly) {
            event.preventDefault()
            onTitleEnter?.()
          }
        }}
      />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Select
          value={draft.notebookId ?? "unfiled"}
          items={books}
          disabled={readOnly}
          onValueChange={(value) => {
            if (typeof value === "string")
              onChange({ notebookId: value === "unfiled" ? null : value })
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label="笔记本"
            className="w-auto gap-1.5 border-transparent bg-muted/60 text-xs font-normal text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <BookOpenIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            <SelectGroup>
              {books.map((book) => (
                <SelectItem key={book.value} value={book.value}>
                  {book.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <AnimatePresence initial={false}>
            {draft.tags.map((tag) => (
              <motion.span
                key={tag}
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.94 }}
                transition={TAG_TRANSITION}
                className="inline-flex"
              >
                <Badge variant="secondary" className="gap-1 font-normal">
                  <TagIcon className="size-3 text-muted-foreground" aria-hidden="true" />
                  <span>{tag}</span>
                  {!readOnly && (
                    <button
                      type="button"
                      aria-label={`移除标签 ${tag}`}
                      onClick={() => removeTag(tag)}
                      className="ml-0.5 inline-flex size-3.5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <XIcon className="size-2.5" aria-hidden="true" />
                    </button>
                  )}
                </Badge>
              </motion.span>
            ))}
          </AnimatePresence>

          {!readOnly && (
            <AnimatePresence mode="wait" initial={false}>
              {addingTag ? (
                <motion.div
                  key="tag-input"
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={TAG_TRANSITION}
                  className="inline-flex items-center"
                >
                  <input
                    ref={tagInputRef}
                    autoFocus
                    type="text"
                    aria-label="添加标签"
                    placeholder="输入标签，回车确认"
                    maxLength={60}
                    value={tagDraft}
                    className="w-36 rounded-md border border-input bg-background px-2 py-0.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
                    onChange={(event) => {
                      const next = event.target.value
                      if (!composingTag && /[,，]/.test(next)) {
                        commitTags(next)
                        setTagDraft("")
                      } else {
                        setTagDraft(next)
                      }
                    }}
                    onCompositionStart={() => {
                      setComposingTag(true)
                      onComposition(true)
                    }}
                    onCompositionEnd={() => {
                      setComposingTag(false)
                      onComposition(false)
                    }}
                    onBlur={finishTagInput}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !composingTag) {
                        event.preventDefault()
                        commitTags(tagDraft)
                        setTagDraft("")
                      } else if (event.key === "Escape") {
                        event.preventDefault()
                        setTagDraft("")
                        setAddingTag(false)
                      } else if (
                        event.key === "Backspace" &&
                        !tagDraft &&
                        draft.tags.length > 0
                      ) {
                        removeTag(draft.tags[draft.tags.length - 1])
                      }
                    }}
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="tag-trigger"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={TAG_TRANSITION}
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-xs font-normal text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setAddingTag(true)
                      requestAnimationFrame(() => tagInputRef.current?.focus())
                    }}
                  >
                    <PlusIcon aria-hidden="true" />
                    添加标签
                  </Button>
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>
      </div>
    </div>
  )
}
