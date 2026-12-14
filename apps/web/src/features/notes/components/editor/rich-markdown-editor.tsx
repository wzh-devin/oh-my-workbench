import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react"
import { EditorContent, useEditor, type Editor } from "@tiptap/react"
import { NodeSelection, TextSelection } from "@tiptap/pm/state"
import StarterKit from "@tiptap/starter-kit"
import Placeholder from "@tiptap/extension-placeholder"
import TaskList from "@tiptap/extension-task-list"
import TaskItem from "@tiptap/extension-task-item"
import Image from "@tiptap/extension-image"
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table"
import { Markdown } from "tiptap-markdown"
import {
  BoldIcon,
  BookOpenIcon,
  CheckIcon,
  Code2Icon,
  CodeIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileUpIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ImagePlusIcon,
  ItalicIcon,
  KeyRoundIcon,
  LayoutTemplateIcon,
  Link2Icon,
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  ListTreeIcon,
  MinusIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PilcrowIcon,
  QuoteIcon,
  StrikethroughIcon,
  Table2Icon,
  TypeIcon,
  UnlinkIcon,
  XIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { noteApi, type AttachmentUpload, type LinkPreview } from "../../api/api"
import {
  LinkCard,
  LINK_VIEW_MODE,
  type LinkViewMode,
} from "./link-card-extension"
import { ShikiCodeBlock } from "./code-block-extension"
import { cn } from "@/lib/utils"
import "./rich-markdown-editor.css"

type MarkdownStorage = {
  markdown?: {
    getMarkdown: () => string
  }
}

type SlashTriggers = {
  pickImage: () => void
  pickFile: () => void
}

type SlashItem = {
  id: string
  group: "基础块" | "媒体与文件" | "快捷模板"
  label: string
  hint: string
  keywords: string[]
  icon: typeof Heading1Icon
  run: (editor: Editor, triggers: SlashTriggers) => void
}

const SLASH_ITEMS: SlashItem[] = [
  {
    id: "paragraph",
    group: "基础块",
    label: "正文",
    hint: "普通段落",
    keywords: ["p", "text", "zhengwen", "duanluo"],
    icon: PilcrowIcon,
    run: (ed) => ed.chain().focus().setParagraph().run(),
  },
  {
    id: "h1",
    group: "基础块",
    label: "一级标题",
    hint: "# + 空格",
    keywords: ["h1", "heading", "biaoti", "1"],
    icon: Heading1Icon,
    run: (ed) => ed.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    id: "h2",
    group: "基础块",
    label: "二级标题",
    hint: "## + 空格",
    keywords: ["h2", "heading", "biaoti", "2"],
    icon: Heading2Icon,
    run: (ed) => ed.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: "h3",
    group: "基础块",
    label: "三级标题",
    hint: "### + 空格",
    keywords: ["h3", "heading", "biaoti", "3"],
    icon: Heading3Icon,
    run: (ed) => ed.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    id: "bullet",
    group: "基础块",
    label: "无序列表",
    hint: "- + 空格",
    keywords: ["ul", "bullet", "list", "liebiao"],
    icon: ListIcon,
    run: (ed) => ed.chain().focus().toggleBulletList().run(),
  },
  {
    id: "ordered",
    group: "基础块",
    label: "有序列表",
    hint: "1. + 空格",
    keywords: ["ol", "ordered", "list", "youxu"],
    icon: ListOrderedIcon,
    run: (ed) => ed.chain().focus().toggleOrderedList().run(),
  },
  {
    id: "task",
    group: "基础块",
    label: "待办清单",
    hint: "[ ] + 空格",
    keywords: ["todo", "task", "check", "daiban", "qingdan"],
    icon: ListTodoIcon,
    run: (ed) => ed.chain().focus().toggleTaskList().run(),
  },
  {
    id: "quote",
    group: "基础块",
    label: "引用",
    hint: "> + 空格",
    keywords: ["quote", "blockquote", "yinyong"],
    icon: QuoteIcon,
    run: (ed) => ed.chain().focus().toggleBlockquote().run(),
  },
  {
    id: "code",
    group: "基础块",
    label: "代码块",
    hint: "``` + 回车",
    keywords: ["code", "codeblock", "daima"],
    icon: Code2Icon,
    run: (ed) => ed.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: "table",
    group: "基础块",
    label: "表格",
    hint: "插入 3×3 表格",
    keywords: ["table", "biaoge"],
    icon: Table2Icon,
    run: (ed) =>
      ed
        .chain()
        .focus()
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run(),
  },
  {
    id: "hr",
    group: "基础块",
    label: "分隔线",
    hint: "---",
    keywords: ["hr", "divider", "rule", "fenge"],
    icon: MinusIcon,
    run: (ed) => ed.chain().focus().setHorizontalRule().run(),
  },
  {
    id: "image",
    group: "媒体与文件",
    label: "上传图片",
    hint: "自动转存至默认存储",
    keywords: ["img", "image", "photo", "tupian"],
    icon: ImagePlusIcon,
    run: (_ed, triggers) => triggers.pickImage(),
  },
  {
    id: "file",
    group: "媒体与文件",
    label: "上传文件",
    hint: "自动转存至默认存储",
    keywords: ["file", "upload", "attachment", "wenjian", "fujian"],
    icon: FileUpIcon,
    run: (_ed, triggers) => triggers.pickFile(),
  },
  {
    id: "tpl-diary",
    group: "快捷模板",
    label: "日记模板",
    hint: "今日记录结构",
    keywords: ["diary", "template", "riji", "moban"],
    icon: BookOpenIcon,
    run: (ed) =>
      ed
        .chain()
        .focus()
        .insertContent([
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "今日记录" }],
          },
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [{ type: "paragraph" }],
              },
            ],
          },
        ])
        .run(),
  },
  {
    id: "tpl-credential",
    group: "快捷模板",
    label: "凭证记录模板",
    hint: "服务 / 账号 / 密钥",
    keywords: ["credential", "secret", "template", "pingzheng", "moban"],
    icon: KeyRoundIcon,
    run: (ed) =>
      ed
        .chain()
        .focus()
        .insertContent([
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "服务" }],
          },
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "地址：" }],
                  },
                ],
              },
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "账号：" }],
                  },
                ],
              },
            ],
          },
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "密钥" }],
          },
          {
            type: "codeBlock",
            attrs: { language: "text" },
          },
        ])
        .run(),
  },
]

type SlashMenuState = {
  from: number
  to: number
  query: string
  top: number
  left: number
}

type BubbleMenuState = {
  top: number
  left: number
  heading: number
  bold: boolean
  italic: boolean
  strike: boolean
  code: boolean
  href: string
}

type LinkPopoverState = {
  from: number
  to: number
  href: string
  text: string
  mode: LinkViewMode
  top: number
  left: number
}

type TocHeading = {
  id: string
  pos: number
  level: number
  text: string
}

const FLOATING_EASE = [0.22, 1, 0.36, 1] as const
const FLOATING_TRANSITION = { duration: 0.15, ease: FLOATING_EASE }
const PANEL_REVEAL = { duration: 0.2, ease: FLOATING_EASE }
const TOC_ACTIVE_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}
const HTTP_URL_RE = /^https?:\/\/[^\s<>"]+$/i

/** 提取文档中的全部非空标题节点，用于生成右侧实时目录大纲。 */
function extractHeadings(editor: Editor): TocHeading[] {
  const items: TocHeading[] = []
  let index = 0
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return
    const text = node.textContent.trim()
    if (!text) return
    const level = typeof node.attrs.level === "number" ? node.attrs.level : 1
    items.push({
      id: `h-${index++}-${pos}`,
      pos,
      level,
      text,
    })
  })
  return items
}

/** 根据当前光标位置推断所属的目录标题 ID。 */
function activeHeadingIdForPos(
  items: TocHeading[],
  cursorPos: number
): string | null {
  if (!items.length) return null
  let current = items[0].id
  for (const item of items) {
    if (item.pos <= cursorPos) {
      current = item.id
    } else {
      break
    }
  }
  return current
}

const linkPreviewCache = new Map<string, LinkPreview>()

/** 读取 Tiptap 当前文档的标准 Markdown 文本。 */
function readMarkdown(editor: Editor): string {
  const storage = editor.storage as MarkdownStorage
  return storage.markdown?.getMarkdown() ?? ""
}

/** 规范化用户输入的链接地址，无协议时默认补全 https://。 */
function normalizeHref(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    return parsed.toString()
  } catch {
    return null
  }
}

/** 解析链接的备用元数据（在接口超时或失败时降级使用域名）。 */
function fallbackPreview(url: string): LinkPreview {
  let host = url
  try {
    host = new URL(url).hostname
  } catch {
    // 保留原字符串作为兜底标题
  }
  return {
    url,
    title: host,
    description: "",
    siteName: host,
    icon: "",
    image: "",
  }
}

/** 获取光标所在行内链接的完整文档起止位置与文本。 */
function findLinkRangeAtPos(
  editor: Editor,
  pos: number
): { from: number; to: number; href: string; text: string } | null {
  const { doc } = editor.state
  const $pos = doc.resolve(pos)
  const parent = $pos.parent
  const parentStart = $pos.start()
  const offset = $pos.parentOffset

  let cursor = 0
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i)
    const start = cursor
    const end = cursor + child.nodeSize
    cursor = end
    const linkMark = child.marks.find((m) => m.type.name === "link")
    if (!linkMark) continue
    if (offset >= start && offset <= end) {
      const href = String(linkMark.attrs.href ?? "")
      if (!href) return null
      // 合并相邻同 href 的文本节点
      let from = parentStart + start
      let to = parentStart + end
      let text = child.textContent
      for (let prev = i - 1; prev >= 0; prev--) {
        const node = parent.child(prev)
        const mark = node.marks.find(
          (m) => m.type.name === "link" && m.attrs.href === href
        )
        if (!mark) break
        from -= node.nodeSize
        text = node.textContent + text
      }
      for (let next = i + 1; next < parent.childCount; next++) {
        const node = parent.child(next)
        const mark = node.marks.find(
          (m) => m.type.name === "link" && m.attrs.href === href
        )
        if (!mark) break
        to += node.nodeSize
        text += node.textContent
      }
      return { from, to, href, text }
    }
  }
  return null
}

/** 计算浮条在编辑器容器内的安全定位（优先显示在选区上方，空间不足时自动翻转至下方）。 */
function computeFloatingCoords(
  editor: Editor,
  container: HTMLElement | null,
  from: number,
  to: number,
  barWidth: number
): { top: number; left: number } | null {
  if (!container) return null
  const rect = container.getBoundingClientRect()
  const start = editor.view.coordsAtPos(from)
  const end = editor.view.coordsAtPos(to)
  const centerX = (start.left + end.right) / 2 - rect.left
  const left = Math.min(
    Math.max(12, centerX - barWidth / 2),
    Math.max(12, rect.width - barWidth - 12)
  )
  const aboveTop = Math.min(start.top, end.top) - rect.top - 44
  const top =
    aboveTop >= 8 ? aboveTop : Math.max(start.bottom, end.bottom) - rect.top + 8
  return { top, left }
}

/** 飞书风格无框所见即所得编辑器：划词悬浮格式条、/ 斜杠命令、粘贴链接三视图切换、粘贴/拖入文件自动转存。 */
export function RichMarkdownEditor({
  value,
  readOnly,
  onChange,
  onComposition,
  onUploadFiles,
}: {
  value: string
  readOnly: boolean
  onChange: (markdown: string) => void
  onComposition: (active: boolean) => void
  onUploadFiles: (files: File[]) => Promise<AttachmentUpload[]>
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lastEmittedRef = useRef(value)
  const uploadHandlerRef = useRef(onUploadFiles)
  const copyTimerRef = useRef<number | null>(null)

  const [slash, setSlash] = useState<SlashMenuState | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [bubble, setBubble] = useState<BubbleMenuState | null>(null)
  const [bubbleLinkEditing, setBubbleLinkEditing] = useState(false)
  const [bubbleLinkInput, setBubbleLinkInput] = useState("")
  const [linkPopover, setLinkPopover] = useState<LinkPopoverState | null>(null)
  const [loadingPreviewUrl, setLoadingPreviewUrl] = useState<string | null>(
    null
  )
  const [copiedLink, setCopiedLink] = useState(false)
  const [composing, setComposing] = useState(false)
  const [headings, setHeadings] = useState<TocHeading[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null)
  const [tocOpen, setTocOpen] = useState(true)

  const headingsRef = useRef(headings)
  useEffect(() => {
    headingsRef.current = headings
  }, [headings])

  const syncOutline = useCallback((ed: Editor) => {
    const next = extractHeadings(ed)
    setHeadings(next)
    setActiveHeadingId(activeHeadingIdForPos(next, ed.state.selection.from))
  }, [])

  useEffect(() => {
    uploadHandlerRef.current = onUploadFiles
  }, [onUploadFiles])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const fetchLinkPreview = useCallback(
    async (url: string): Promise<LinkPreview> => {
      const cached = linkPreviewCache.get(url)
      if (cached) return cached
      setLoadingPreviewUrl(url)
      try {
        const preview = await noteApi.linkPreview(url)
        linkPreviewCache.set(url, preview)
        return preview
      } catch {
        return fallbackPreview(url)
      } finally {
        setLoadingPreviewUrl((current) => (current === url ? null : current))
      }
    },
    []
  )

  const insertUploads = useCallback(
    async (editor: Editor, files: File[]) => {
      if (!files.length || readOnly) return
      const uploaded = await uploadHandlerRef.current(files)
      if (!uploaded.length) return
      const chain = editor.chain().focus()
      for (const item of uploaded) {
        if (item.isImage) {
          chain.setImage({ src: item.url, alt: item.name })
        } else {
          chain.insertContent([
            {
              type: "text",
              text: `📎 ${item.name}`,
              marks: [{ type: "link", attrs: { href: item.url } }],
            },
            { type: "text", text: " " },
          ])
        }
      }
      chain.run()
    },
    [readOnly]
  )

  const filteredSlashItems = useMemo(() => {
    if (!slash) return []
    const q = slash.query.trim().toLowerCase()
    if (!q) return SLASH_ITEMS
    return SLASH_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.includes(q))
    )
  }, [slash])

  const slashStateRef = useRef(slash)
  const filteredRef = useRef(filteredSlashItems)
  const slashIndexRef = useRef(slashIndex)
  const composingRef = useRef(composing)

  useEffect(() => {
    slashStateRef.current = slash
    filteredRef.current = filteredSlashItems
    slashIndexRef.current = slashIndex
    composingRef.current = composing
  }, [slash, filteredSlashItems, slashIndex, composing])

  const updateSlashMenu = useCallback((ed: Editor) => {
    if (!ed.isEditable) {
      setSlash(null)
      return
    }
    const { selection } = ed.state
    if (!selection.empty || ed.isActive("codeBlock")) {
      setSlash(null)
      return
    }
    const { $from } = selection
    const textBefore = $from.parent.textBetween(
      0,
      $from.parentOffset,
      undefined,
      "\ufffc"
    )
    const match = textBefore.match(/(?:^|\s)\/([^\s/]{0,20})$/)
    if (!match) {
      setSlash(null)
      return
    }
    const slashOffset = match[0].lastIndexOf("/")
    const from = $from.pos - (match[0].length - slashOffset)
    const to = $from.pos
    const coords = ed.view.coordsAtPos(to)
    const container = containerRef.current?.getBoundingClientRect()
    if (!container) return
    const top = Math.min(
      Math.max(8, coords.bottom - container.top + 6),
      Math.max(8, container.height - 280)
    )
    const left = Math.min(
      Math.max(12, coords.left - container.left),
      Math.max(12, container.width - 260)
    )
    setSlash({ from, to, query: match[1], top, left })
    setSlashIndex(0)
  }, [])

  const updateFloatingMenus = useCallback((ed: Editor) => {
    if (!ed.isEditable || composingRef.current) {
      setBubble(null)
      setLinkPopover(null)
      return
    }
    const { selection } = ed.state
    if (selection instanceof NodeSelection) {
      setBubble(null)
      setLinkPopover(null)
      return
    }

    // 1. 划词选区 -> 显示悬浮格式条
    if (!selection.empty && !ed.isActive("codeBlock")) {
      setLinkPopover(null)
      const coords = computeFloatingCoords(
        ed,
        containerRef.current,
        selection.from,
        selection.to,
        320
      )
      if (!coords) return
      let heading = 0
      for (const level of [1, 2, 3] as const) {
        if (ed.isActive("heading", { level })) {
          heading = level
          break
        }
      }
      setBubble({
        top: coords.top,
        left: coords.left,
        heading,
        bold: ed.isActive("bold"),
        italic: ed.isActive("italic"),
        strike: ed.isActive("strike"),
        code: ed.isActive("code"),
        href: String(ed.getAttributes("link").href ?? ""),
      })
      return
    }

    setBubble(null)
    setBubbleLinkEditing(false)

    // 2. 光标落在行内链接内 -> 显示链接视图切换浮条
    if (selection.empty && ed.isActive("link")) {
      const range = findLinkRangeAtPos(ed, selection.from)
      if (range) {
        const coords = computeFloatingCoords(
          ed,
          containerRef.current,
          range.from,
          range.to,
          310
        )
        if (coords) {
          const mode =
            range.text.trim() === range.href.trim()
              ? LINK_VIEW_MODE.URL
              : LINK_VIEW_MODE.TITLE
          setLinkPopover({
            ...range,
            mode,
            top: coords.top,
            left: coords.left,
          })
          return
        }
      }
    }

    setLinkPopover(null)
  }, [])

  const runSlashItem = useCallback((ed: Editor, item: SlashItem) => {
    const active = slashStateRef.current
    if (active) {
      ed.chain().focus().deleteRange({ from: active.from, to: active.to }).run()
    }
    setSlash(null)
    item.run(ed, {
      pickImage: () => imageInputRef.current?.click(),
      pickFile: () => fileInputRef.current?.click(),
    })
  }, [])

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        link: {
          openOnClick: false,
          autolink: true,
        },
      }),
      ShikiCodeBlock,
      Placeholder.configure({
        placeholder:
          "输入正文，按 / 唤醒命令与模板，粘贴链接可切换视图，拖入文件自动转存…",
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Image.configure({ allowBase64: false }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      LinkCard,
      Markdown.configure({
        html: false,
        transformPastedText: true,
        transformCopiedText: true,
      }),
    ],
    content: value,
    editable: !readOnly,
    onCreate: ({ editor: ed }) => {
      syncOutline(ed)
    },
    onUpdate: ({ editor: ed }) => {
      const next = readMarkdown(ed)
      if (next !== lastEmittedRef.current) {
        lastEmittedRef.current = next
        onChange(next)
      }
      updateSlashMenu(ed)
      updateFloatingMenus(ed)
      syncOutline(ed)
    },
    onSelectionUpdate: ({ editor: ed }) => {
      updateSlashMenu(ed)
      updateFloatingMenus(ed)
      setActiveHeadingId(
        activeHeadingIdForPos(headingsRef.current, ed.state.selection.from)
      )
    },
    editorProps: {
      handleDOMEvents: {
        mousedown: (view, event) => {
          if (readOnly || event.button !== 0 || event.target !== view.dom) {
            return false
          }
          const children = Array.from(view.dom.children)
          if (!children.length) return false

          const y = event.clientY
          const { doc } = view.state
          const blocks: Array<{
            pos: number
            end: number
            type: string
            empty: boolean
            rect: DOMRect
          }> = []
          doc.forEach((node, offset, index) => {
            const el = children[index]
            if (!el) return
            blocks.push({
              pos: offset,
              end: offset + node.nodeSize,
              type: node.type.name,
              empty: node.type.name === "paragraph" && node.content.size === 0,
              rect: el.getBoundingClientRect(),
            })
          })
          if (!blocks.length) return false

          const insertParagraphAt = (pos: number) => {
            event.preventDefault()
            const paragraph = view.state.schema.nodes.paragraph.create()
            const tr = view.state.tr.insert(pos, paragraph)
            tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)))
            view.dispatch(tr)
            view.focus()
            return true
          }

          // 点击首块上方空白且首块非空段落 -> 在顶部插入段落
          if (y < blocks[0].rect.top && !blocks[0].empty) {
            return insertParagraphAt(0)
          }

          // 点击相邻两个块之间的间隙 -> 自动插入空段落以便输入
          for (let i = 0; i < blocks.length - 1; i++) {
            const prev = blocks[i]
            const next = blocks[i + 1]
            if (y >= prev.rect.bottom - 2 && y <= next.rect.top + 2) {
              if (prev.empty || next.empty) return false
              return insertParagraphAt(next.pos)
            }
          }

          // 点击末块下方空白且末块非空段落 -> 在底部追加段落
          const last = blocks[blocks.length - 1]
          if (y > last.rect.bottom && !last.empty) {
            return insertParagraphAt(doc.content.size)
          }
          return false
        },
        compositionstart: () => {
          setComposing(true)
          onComposition(true)
          setBubble(null)
          return false
        },
        compositionend: () => {
          setComposing(false)
          onComposition(false)
          return false
        },
      },
      handleKeyDown: (view, event) => {
        const activeSlash = slashStateRef.current
        if (!activeSlash) {
          if (event.key === "Escape") {
            setBubble(null)
            setBubbleLinkEditing(false)
            setLinkPopover(null)
          }
          return false
        }
        const items = filteredRef.current
        if (event.key === "Escape") {
          event.preventDefault()
          setSlash(null)
          return true
        }
        if (!items.length) return false
        if (event.key === "ArrowDown") {
          event.preventDefault()
          setSlashIndex((idx) => (idx + 1) % items.length)
          return true
        }
        if (event.key === "ArrowUp") {
          event.preventDefault()
          setSlashIndex((idx) => (idx - 1 + items.length) % items.length)
          return true
        }
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault()
          const picked = items[slashIndexRef.current] ?? items[0]
          if (picked && editor) {
            runSlashItem(editor, picked)
          } else {
            view.focus()
          }
          return true
        }
        return false
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? [])
        if (files.length) {
          event.preventDefault()
          if (editor) void insertUploads(editor, files)
          return true
        }

        const pastedText =
          event.clipboardData?.getData("text/plain")?.trim() ?? ""
        if (
          editor &&
          !readOnly &&
          HTTP_URL_RE.test(pastedText) &&
          !editor.isActive("codeBlock")
        ) {
          event.preventDefault()
          const { selection } = editor.state
          if (!selection.empty) {
            editor
              .chain()
              .focus()
              .extendMarkRange("link")
              .setLink({ href: pastedText })
              .run()
            return true
          }
          const insertPos = selection.from
          editor
            .chain()
            .focus()
            .insertContent({
              type: "text",
              text: pastedText,
              marks: [{ type: "link", attrs: { href: pastedText } }],
            })
            .setTextSelection(
              insertPos + Math.max(1, Math.floor(pastedText.length / 2))
            )
            .run()
          // 后台预热链接元数据，点击“标题视图”或“卡片视图”时可即刻呈现。
          void fetchLinkPreview(pastedText)
          return true
        }
        return false
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (!files.length) return false
        event.preventDefault()
        if (editor) void insertUploads(editor, files)
        return true
      },
    },
  })

  // 外部切换笔记或恢复历史版本时同步内容。
  useEffect(() => {
    if (!editor) return
    editor.setEditable(!readOnly)
  }, [editor, readOnly])

  useEffect(() => {
    if (!editor) return
    if (value === lastEmittedRef.current) return
    lastEmittedRef.current = value
    editor.commands.setContent(value, { emitUpdate: false })
    // 等待下帧同步目录，避免在 effect 内直接触发同步级联渲染。
    const frame = window.requestAnimationFrame(() => syncOutline(editor))
    return () => window.cancelAnimationFrame(frame)
  }, [editor, value, syncOutline])

  const jumpToHeading = (item: TocHeading) => {
    if (!editor) return
    setActiveHeadingId(item.id)
    const dom = editor.view.nodeDOM(item.pos)
    if (dom instanceof HTMLElement) {
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches
      dom.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "start",
      })
    }
    editor
      .chain()
      .focus()
      .setTextSelection(Math.min(item.pos + 1, editor.state.doc.content.size))
      .run()
  }

  const handleEditorScroll = () => {
    if (!editor || !headingsRef.current.length || !containerRef.current) return
    const containerTop = containerRef.current.getBoundingClientRect().top
    let current = headingsRef.current[0].id
    for (const item of headingsRef.current) {
      const dom = editor.view.nodeDOM(item.pos)
      if (!(dom instanceof HTMLElement)) continue
      if (dom.getBoundingClientRect().top - containerTop <= 72) {
        current = item.id
      } else {
        break
      }
    }
    setActiveHeadingId((prev) => (prev === current ? prev : current))
  }

  const minHeadingLevel = useMemo(
    () =>
      headings.reduce(
        (min, item) => (item.level < min ? item.level : min),
        headings[0]?.level ?? 1
      ),
    [headings]
  )

  const switchInlineLinkView = async (targetMode: LinkViewMode) => {
    if (!editor || !linkPopover || readOnly) return
    const { from, to, href } = linkPopover

    if (targetMode === LINK_VIEW_MODE.URL) {
      editor
        .chain()
        .focus()
        .deleteRange({ from, to })
        .insertContentAt(from, {
          type: "text",
          text: href,
          marks: [{ type: "link", attrs: { href } }],
        })
        .setTextSelection(from + Math.max(1, Math.floor(href.length / 2)))
        .run()
      return
    }

    const preview = await fetchLinkPreview(href)

    if (targetMode === LINK_VIEW_MODE.TITLE) {
      const label = preview.title || fallbackPreview(href).title
      editor
        .chain()
        .focus()
        .deleteRange({ from, to })
        .insertContentAt(from, {
          type: "text",
          text: label,
          marks: [{ type: "link", attrs: { href } }],
        })
        .setTextSelection(from + Math.max(1, Math.floor(label.length / 2)))
        .run()
      return
    }

    // 卡片视图：若链接独占整段则直接替换段落，否则在当前段落后插入卡片块。
    const { doc } = editor.state
    const $from = doc.resolve(from)
    const parent = $from.parent
    const parentBefore = $from.before()
    const parentAfter = $from.after()
    const onlyLinkInParagraph =
      parent.type.name === "paragraph" &&
      parent.textContent.trim() === linkPopover.text.trim()

    const cardNode = {
      type: "linkCard",
      attrs: {
        url: href,
        title: preview.title || fallbackPreview(href).title,
        description: preview.description,
        siteName: preview.siteName,
        icon: preview.icon,
        image: preview.image,
      },
    }

    setLinkPopover(null)
    if (onlyLinkInParagraph) {
      editor
        .chain()
        .focus()
        .deleteRange({ from: parentBefore, to: parentAfter })
        .insertContentAt(parentBefore, cardNode)
        .run()
    } else {
      editor
        .chain()
        .focus()
        .deleteRange({ from, to })
        .insertContentAt(
          Math.min(parentAfter - (to - from), editor.state.doc.content.size),
          cardNode
        )
        .run()
    }
  }

  const copyActiveLink = async () => {
    if (!linkPopover) return
    try {
      await navigator.clipboard.writeText(linkPopover.href)
      setCopiedLink(true)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedLink(false), 1600)
    } catch {
      toast.error("复制链接失败")
    }
  }

  const submitBubbleLink = (event: FormEvent) => {
    event.preventDefault()
    if (!editor) return
    const href = normalizeHref(bubbleLinkInput)
    if (!href) {
      toast.error("请输入有效的网页链接")
      return
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run()
    setBubbleLinkEditing(false)
    setBubbleLinkInput("")
  }

  const isPreviewLoading =
    Boolean(linkPopover) && loadingPreviewUrl === linkPopover?.href

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-label="上传图片"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ""
          if (editor && files.length) void insertUploads(editor, files)
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        aria-label="上传文件"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ""
          if (editor && files.length) void insertUploads(editor, files)
        }}
      />

      <div className="relative flex min-h-0 min-w-0 flex-1">
        <div
          ref={containerRef}
          className="rich-md-editor relative flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <AnimatePresence initial={false}>
            {!tocOpen && (
              <motion.button
                key="toc-open-trigger"
                type="button"
                aria-label="展开文档目录"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={FLOATING_TRANSITION}
                onClick={() => setTocOpen(true)}
                className="absolute top-2 right-4 z-20 hidden items-center gap-1.5 rounded-lg border border-border bg-background/95 px-2.5 py-1 text-xs font-medium text-muted-foreground shadow-xs transition-[color,background-color,scale] hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.98] motion-reduce:transition-none lg:inline-flex"
              >
                <PanelRightOpenIcon className="size-3.5" aria-hidden="true" />
                <span>目录</span>
              </motion.button>
            )}
          </AnimatePresence>
          <ScrollArea
            aria-label="富文本编辑区"
            onScrollCapture={handleEditorScroll}
            className="min-h-0 min-w-0 flex-1"
          >
            <div
              className={cn(
                "min-h-full w-full px-1 py-3",
                tocOpen ? "pr-4 lg:pr-64" : "pr-4"
              )}
            >
              <EditorContent editor={editor} />
            </div>
          </ScrollArea>

          {/* 划词悬浮格式条 */}
          <AnimatePresence>
            {bubble && editor && !readOnly && (
              <motion.div
                key="bubble-menu"
                role="toolbar"
                aria-label="文本格式浮条"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={FLOATING_TRANSITION}
                style={{ top: bubble.top, left: bubble.left }}
                className="absolute z-40 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
              >
                <AnimatePresence mode="wait" initial={false}>
                  {bubbleLinkEditing ? (
                    <motion.form
                      key="bubble-link-form"
                      initial={{ opacity: 0, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -3 }}
                      transition={FLOATING_TRANSITION}
                      onSubmit={submitBubbleLink}
                      className="flex items-center gap-1 px-1"
                    >
                      <input
                        type="text"
                        autoFocus
                        placeholder="https://example.com"
                        value={bubbleLinkInput}
                        onChange={(event) =>
                          setBubbleLinkInput(event.target.value)
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault()
                            setBubbleLinkEditing(false)
                            editor.commands.focus()
                          }
                        }}
                        className="h-6 w-48 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:border-ring"
                      />
                      <button
                        type="submit"
                        aria-label="确认链接"
                        className="inline-flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground transition-colors hover:bg-primary/90"
                      >
                        <CheckIcon className="size-3" aria-hidden="true" />
                      </button>
                      {bubble.href && (
                        <button
                          type="button"
                          aria-label="移除链接"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            editor.chain().focus().unsetLink().run()
                            setBubbleLinkEditing(false)
                          }}
                          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                        >
                          <UnlinkIcon className="size-3" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="取消编辑链接"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setBubbleLinkEditing(false)
                          editor.commands.focus()
                        }}
                        className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <XIcon className="size-3" aria-hidden="true" />
                      </button>
                    </motion.form>
                  ) : (
                    <motion.div
                      key="bubble-format-actions"
                      initial={{ opacity: 0, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -3 }}
                      transition={FLOATING_TRANSITION}
                      className="flex items-center gap-0.5"
                    >
                      {(
                        [
                          { level: 0, label: "正文" },
                          { level: 1, label: "H1" },
                          { level: 2, label: "H2" },
                          { level: 3, label: "H3" },
                        ] as const
                      ).map(({ level, label }) => {
                        const active = bubble.heading === level
                        return (
                          <button
                            key={level}
                            type="button"
                            aria-pressed={active}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                              if (level === 0) {
                                editor.chain().focus().setParagraph().run()
                              } else {
                                editor
                                  .chain()
                                  .focus()
                                  .toggleHeading({ level })
                                  .run()
                              }
                            }}
                            className={cn(
                              "rounded-md px-1.5 py-1 font-medium transition-colors",
                              active
                                ? "bg-secondary text-foreground"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground"
                            )}
                          >
                            {label}
                          </button>
                        )
                      })}
                      <span
                        className="mx-0.5 h-3.5 w-px bg-border"
                        aria-hidden="true"
                      />
                      {(
                        [
                          {
                            label: "加粗",
                            active: bubble.bold,
                            icon: BoldIcon,
                            run: () =>
                              editor.chain().focus().toggleBold().run(),
                          },
                          {
                            label: "斜体",
                            active: bubble.italic,
                            icon: ItalicIcon,
                            run: () =>
                              editor.chain().focus().toggleItalic().run(),
                          },
                          {
                            label: "删除线",
                            active: bubble.strike,
                            icon: StrikethroughIcon,
                            run: () =>
                              editor.chain().focus().toggleStrike().run(),
                          },
                          {
                            label: "行内代码",
                            active: bubble.code,
                            icon: CodeIcon,
                            run: () =>
                              editor.chain().focus().toggleCode().run(),
                          },
                        ] as const
                      ).map(({ label, active, icon: Icon, run }) => (
                        <button
                          key={label}
                          type="button"
                          aria-label={label}
                          aria-pressed={active}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={run}
                          className={cn(
                            "inline-flex size-6 items-center justify-center rounded-md transition-colors",
                            active
                              ? "bg-secondary text-foreground"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground"
                          )}
                        >
                          <Icon className="size-3.5" aria-hidden="true" />
                        </button>
                      ))}
                      <span
                        className="mx-0.5 h-3.5 w-px bg-border"
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        aria-label="设置链接"
                        aria-pressed={Boolean(bubble.href)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setBubbleLinkInput(bubble.href)
                          setBubbleLinkEditing(true)
                        }}
                        className={cn(
                          "inline-flex size-6 items-center justify-center rounded-md transition-colors",
                          bubble.href
                            ? "bg-secondary text-foreground"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground"
                        )}
                      >
                        <Link2Icon className="size-3.5" aria-hidden="true" />
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 链接三视图切换浮条（链接视图 / 标题视图 / 卡片视图） */}
          <AnimatePresence>
            {linkPopover && editor && !readOnly && (
              <motion.div
                key="link-view-bar"
                role="toolbar"
                aria-label="链接显示视图"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={FLOATING_TRANSITION}
                style={{ top: linkPopover.top, left: linkPopover.left }}
                className="absolute z-40 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
              >
                {(
                  [
                    {
                      mode: LINK_VIEW_MODE.URL,
                      label: "链接视图",
                      icon: Link2Icon,
                    },
                    {
                      mode: LINK_VIEW_MODE.TITLE,
                      label: "标题视图",
                      icon: TypeIcon,
                    },
                    {
                      mode: LINK_VIEW_MODE.CARD,
                      label: "卡片视图",
                      icon: LayoutTemplateIcon,
                    },
                  ] as const
                ).map(({ mode, label, icon: Icon }) => {
                  const active = linkPopover.mode === mode
                  const busy = isPreviewLoading && mode !== LINK_VIEW_MODE.URL
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={active}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void switchInlineLinkView(mode)}
                      className={cn(
                        "relative inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors",
                        active
                          ? "font-medium text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="note-link-view-pill"
                          transition={TOC_ACTIVE_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-md bg-secondary"
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1">
                        {busy ? (
                          <Spinner className="size-3" />
                        ) : (
                          <Icon className="size-3" aria-hidden="true" />
                        )}
                        <span>{label}</span>
                      </span>
                    </button>
                  )
                })}
                <span
                  className="mx-0.5 h-3.5 w-px bg-border"
                  aria-hidden="true"
                />
                <button
                  type="button"
                  aria-label="复制链接"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void copyActiveLink()}
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {copiedLink ? (
                    <CheckIcon
                      className="size-3 text-foreground"
                      aria-hidden="true"
                    />
                  ) : (
                    <CopyIcon className="size-3" aria-hidden="true" />
                  )}
                </button>
                <a
                  href={linkPopover.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="在新标签页打开链接"
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <ExternalLinkIcon className="size-3" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  aria-label="取消链接"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .setTextSelection({
                        from: linkPopover.from,
                        to: linkPopover.to,
                      })
                      .unsetLink()
                      .setTextSelection(linkPopover.to)
                      .run()
                    setLinkPopover(null)
                  }}
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                >
                  <UnlinkIcon className="size-3" aria-hidden="true" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 飞书风格 / 斜杠命令悬浮菜单 */}
          <AnimatePresence>
            {slash && editor && (
              <motion.div
                key="slash-menu"
                role="listbox"
                aria-label="插入块或模板"
                initial={{ opacity: 0, y: 4, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.97 }}
                transition={FLOATING_TRANSITION}
                style={{ top: slash.top, left: slash.left }}
                className="absolute z-40 w-64 overflow-hidden rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-md"
              >
                {filteredSlashItems.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-muted-foreground">
                    未找到匹配的命令
                  </div>
                ) : (
                  <ScrollArea className="max-h-64">
                    {(["基础块", "媒体与文件", "快捷模板"] as const).map(
                      (groupName) => {
                        const groupItems = filteredSlashItems.filter(
                          (item) => item.group === groupName
                        )
                        if (!groupItems.length) return null
                        return (
                          <div key={groupName} className="mb-1 last:mb-0">
                            <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                              {groupName}
                            </div>
                            {groupItems.map((item) => {
                              const globalIdx = filteredSlashItems.indexOf(item)
                              const active = globalIdx === slashIndex
                              const Icon = item.icon
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  role="option"
                                  aria-selected={active}
                                  onMouseEnter={() => setSlashIndex(globalIdx)}
                                  onMouseDown={(event) => {
                                    event.preventDefault()
                                    runSlashItem(editor, item)
                                  }}
                                  className={cn(
                                    "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                                    active
                                      ? "bg-muted text-foreground"
                                      : "text-foreground/85 hover:bg-muted/60"
                                  )}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <Icon
                                      className="size-3.5 shrink-0 text-muted-foreground"
                                      aria-hidden="true"
                                    />
                                    <span className="truncate font-medium">
                                      {item.label}
                                    </span>
                                  </span>
                                  <span className="shrink-0 text-muted-foreground">
                                    {item.hint}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )
                      }
                    )}
                  </ScrollArea>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 右侧文档目录大纲：绝对定位叠加于右侧，收起/展开仅做 GPU 位移与透明度动画，避免触发编辑器整页重排 */}
        <AnimatePresence initial={false}>
          {tocOpen && (
            <motion.aside
              key="note-toc-sidebar"
              aria-label="文档目录"
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 8 }}
              transition={PANEL_REVEAL}
              className="absolute top-2 right-4 bottom-2 z-20 hidden min-h-0 w-56 flex-col rounded-xl border border-border/75 bg-background/95 p-3 shadow-xs lg:flex"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 pb-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <ListTreeIcon
                    className="size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>目录</span>
                  {headings.length > 0 && (
                    <span className="text-muted-foreground/75 tabular-nums">
                      {headings.length}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="收起文档目录"
                  onClick={() => setTocOpen(false)}
                  className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <PanelRightCloseIcon
                    className="size-3.5"
                    aria-hidden="true"
                  />
                </button>
              </div>

              {headings.length === 0 ? (
                <p className="px-1 py-2 text-xs leading-relaxed text-muted-foreground/75">
                  输入{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground/80">
                    #{" "}
                  </code>{" "}
                  添加标题后，目录将自动生成。
                </p>
              ) : (
                <ScrollArea className="min-h-0 flex-1">
                  <nav
                    aria-label="标题导航"
                    className="relative flex flex-col gap-0.5 pr-1"
                  >
                    {headings.map((item) => {
                      const active = item.id === activeHeadingId
                      const depth = Math.min(
                        3,
                        Math.max(0, item.level - minHeadingLevel)
                      )
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-current={active ? "location" : undefined}
                          onClick={() => jumpToHeading(item)}
                          style={{ paddingLeft: `${depth * 12 + 10}px` }}
                          className={cn(
                            "group relative flex w-full items-center rounded-md py-1.5 pr-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "bg-blue-50/70 font-medium text-blue-600 dark:bg-blue-950/40 dark:text-blue-400"
                              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                          )}
                        >
                          {active && (
                            <motion.span
                              layoutId="note-toc-active-bar"
                              transition={TOC_ACTIVE_SPRING}
                              aria-hidden="true"
                              className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-blue-600 dark:bg-blue-400"
                            />
                          )}
                          <span className="truncate">{item.text}</span>
                        </button>
                      )
                    })}
                  </nav>
                </ScrollArea>
              )}
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
