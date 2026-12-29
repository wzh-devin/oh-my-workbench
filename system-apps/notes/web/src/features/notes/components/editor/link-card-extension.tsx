import { useState } from "react"
import {
  mergeAttributes,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react"
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LayoutTemplateIcon,
  Link2Icon,
  Trash2Icon,
  TypeIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

const CARD_EASE = [0.22, 1, 0.36, 1] as const
const CARD_REVEAL = { duration: 0.2, ease: CARD_EASE }
const ICON_SWAP = { duration: 0.15, ease: CARD_EASE }

export const LINK_VIEW_MODE = {
  URL: "url",
  TITLE: "title",
  CARD: "card",
} as const
export type LinkViewMode = (typeof LINK_VIEW_MODE)[keyof typeof LINK_VIEW_MODE]

export type LinkCardAttrs = {
  url: string
  title: string
  description: string
  siteName: string
  icon: string
  image: string
}

const LINK_CARD_TITLE_PREFIX = "link-card:"

function encodeCardMeta(attrs: LinkCardAttrs): string {
  const params = new URLSearchParams()
  if (attrs.siteName) params.set("s", attrs.siteName)
  if (attrs.description) params.set("d", attrs.description)
  if (attrs.icon) params.set("i", attrs.icon)
  if (attrs.image) params.set("img", attrs.image)
  const query = params.toString()
  return query ? `${LINK_CARD_TITLE_PREFIX}${query}` : LINK_CARD_TITLE_PREFIX
}

function decodeCardMeta(
  rawTitle: string
): Omit<LinkCardAttrs, "url" | "title"> {
  const query = rawTitle.slice(LINK_CARD_TITLE_PREFIX.length)
  const params = new URLSearchParams(query)
  return {
    siteName: params.get("s") ?? "",
    description: params.get("d") ?? "",
    icon: params.get("i") ?? "",
    image: params.get("img") ?? "",
  }
}

function escapeMarkdownText(value: string): string {
  return value.replace(/[[\]\\]/g, "\\$&")
}

function escapeMarkdownTitle(value: string): string {
  return value.replace(/["\\]/g, "\\$&")
}

function safeHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname
  } catch {
    return rawUrl
  }
}

/** 链接卡片块节点视图：展示网页书签信息，悬停或选中时可随时切换为链接视图或标题视图。 */
function LinkCardNodeView({
  node,
  editor,
  selected,
  getPos,
  deleteNode,
}: NodeViewProps) {
  const attrs = node.attrs as LinkCardAttrs
  const [iconFailed, setIconFailed] = useState(false)
  const [imageFailed, setImageFailed] = useState(false)
  const [copied, setCopied] = useState(false)

  const displayTitle = attrs.title || safeHost(attrs.url)
  const displayHost = attrs.siteName || safeHost(attrs.url)
  const editable = editor.isEditable

  const convertToInline = (mode: "url" | "title") => {
    if (!editable) return
    const pos = typeof getPos === "function" ? getPos() : undefined
    if (typeof pos !== "number") return
    const label = mode === LINK_VIEW_MODE.TITLE ? displayTitle : attrs.url
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContentAt(pos, {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: label,
            marks: [{ type: "link", attrs: { href: attrs.url } }],
          },
        ],
      })
      .run()
  }

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(attrs.url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      toast.error("复制链接失败")
    }
  }

  return (
    <NodeViewWrapper
      as="div"
      data-type="link-card"
      className="group/link-card relative my-2.5 select-none"
    >
      {/* 悬停或选中时的视图切换浮条 */}
      {editable && (
        <div
          contentEditable={false}
          className={cn(
            "absolute -top-9 right-0 z-20 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-xs text-popover-foreground shadow-sm transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            selected
              ? "pointer-events-auto translate-y-0 opacity-100"
              : "pointer-events-none translate-y-1 opacity-0 group-hover/link-card:pointer-events-auto group-hover/link-card:translate-y-0 group-hover/link-card:opacity-100 focus-within:pointer-events-auto focus-within:translate-y-0 focus-within:opacity-100"
          )}
        >
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => convertToInline(LINK_VIEW_MODE.URL)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Link2Icon className="size-3" aria-hidden="true" />
            <span>链接</span>
          </button>
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => convertToInline(LINK_VIEW_MODE.TITLE)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <TypeIcon className="size-3" aria-hidden="true" />
            <span>标题</span>
          </button>
          <button
            type="button"
            disabled
            aria-pressed="true"
            className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-1 font-medium text-foreground"
          >
            <LayoutTemplateIcon className="size-3" aria-hidden="true" />
            <span>卡片</span>
          </button>
          <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
          <button
            type="button"
            aria-label="复制链接"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void copyUrl()}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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
          <a
            href={attrs.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="在新标签页打开链接"
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ExternalLinkIcon className="size-3" aria-hidden="true" />
          </a>
          <button
            type="button"
            aria-label="删除链接卡片"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => deleteNode()}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
          >
            <Trash2Icon className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}

      <motion.a
        href={attrs.url}
        target="_blank"
        rel="noopener noreferrer"
        initial={{ opacity: 0, y: 6, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={CARD_REVEAL}
        className={cn(
          "flex min-w-0 items-stretch justify-between gap-4 overflow-hidden rounded-xl border bg-card p-3.5 no-underline transition-colors hover:border-blue-500/35 hover:bg-blue-50/40 dark:hover:border-blue-400/35 dark:hover:bg-blue-950/25",
          selected
            ? "border-blue-500/45 ring-1 ring-blue-500/20 dark:border-blue-400/45 dark:ring-blue-400/20"
            : "border-border"
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
          <div className="flex flex-col gap-1">
            <div className="line-clamp-1 text-sm font-medium text-foreground">
              {displayTitle}
            </div>
            {attrs.description && (
              <div className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                {attrs.description}
              </div>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {attrs.icon && !iconFailed ? (
              <img
                src={attrs.icon}
                alt=""
                aria-hidden="true"
                onError={() => setIconFailed(true)}
                className="size-3.5 shrink-0 rounded-xs object-contain"
              />
            ) : (
              <GlobeIcon className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span className="shrink-0 font-medium text-foreground/80">
              {displayHost}
            </span>
            <span className="truncate opacity-70">{attrs.url}</span>
          </div>
        </div>

        {attrs.image && !imageFailed && (
          <img
            src={attrs.image}
            alt=""
            aria-hidden="true"
            onError={() => setImageFailed(true)}
            className="hidden h-20 w-32 shrink-0 self-center rounded-md border border-border/60 object-cover sm:block"
          />
        )}
      </motion.a>
    </NodeViewWrapper>
  )
}

/** 飞书风格网页书签卡片块，支持与标准 Markdown 双向无损序列化。 */
export const LinkCard = Node.create({
  name: "linkCard",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      url: { default: "" },
      title: { default: "" },
      description: { default: "" },
      siteName: { default: "" },
      icon: { default: "" },
      image: { default: "" },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="link-card"]',
        getAttrs: (element) => {
          if (!(element instanceof HTMLElement)) return false
          const url = element.getAttribute("data-url") ?? ""
          if (!url) return false
          return {
            url,
            title: element.getAttribute("data-title") ?? "",
            description: element.getAttribute("data-description") ?? "",
            siteName: element.getAttribute("data-site-name") ?? "",
            icon: element.getAttribute("data-icon") ?? "",
            image: element.getAttribute("data-image") ?? "",
          }
        },
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "link-card",
        "data-url": HTMLAttributes.url,
        "data-title": HTMLAttributes.title,
        "data-description": HTMLAttributes.description,
        "data-site-name": HTMLAttributes.siteName,
        "data-icon": HTMLAttributes.icon,
        "data-image": HTMLAttributes.image,
      }),
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(LinkCardNodeView)
  },

  addStorage() {
    return {
      markdown: {
        serialize(
          state: {
            write: (text: string) => void
            closeBlock: (node: unknown) => void
          },
          node: { attrs: LinkCardAttrs }
        ) {
          const attrs = node.attrs
          const label = escapeMarkdownText(attrs.title || attrs.url)
          const meta = escapeMarkdownTitle(encodeCardMeta(attrs))
          state.write(`[${label}](${attrs.url} "${meta}")`)
          state.closeBlock(node)
        },
        parse: {
          updateDOM(element: HTMLElement) {
            const paragraphs = Array.from(element.querySelectorAll("p"))
            for (const p of paragraphs) {
              if (p.children.length !== 1) continue
              const first = p.firstElementChild
              if (!(first instanceof HTMLAnchorElement)) continue
              const rawTitle = first.getAttribute("title") ?? ""
              if (!rawTitle.startsWith(LINK_CARD_TITLE_PREFIX)) continue
              // 确保段落中没有多余正文文本，避免误转换行内链接。
              if (
                (p.textContent ?? "").trim() !==
                (first.textContent ?? "").trim()
              ) {
                continue
              }
              const href = first.getAttribute("href") ?? ""
              if (!href) continue
              const meta = decodeCardMeta(rawTitle)
              const card = element.ownerDocument.createElement("div")
              card.setAttribute("data-type", "link-card")
              card.setAttribute("data-url", href)
              card.setAttribute("data-title", (first.textContent ?? "").trim())
              card.setAttribute("data-description", meta.description)
              card.setAttribute("data-site-name", meta.siteName)
              card.setAttribute("data-icon", meta.icon)
              card.setAttribute("data-image", meta.image)
              p.replaceWith(card)
            }
          },
        },
      },
    }
  },
})
