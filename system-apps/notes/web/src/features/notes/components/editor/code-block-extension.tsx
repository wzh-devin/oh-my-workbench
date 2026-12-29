import { useState } from "react"
import {
  mergeAttributes,
  Node,
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  textblockTypeInputRule,
  type NodeViewProps,
} from "@tiptap/react"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import type { Node as PmNode } from "@tiptap/pm/model"
import {
  CheckIcon,
  ChevronDownIcon,
  Code2Icon,
  CopyIcon,
  WrapTextIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  highlightCode,
  resolveCodeBlockLanguage,
  type CodeBlockLine,
} from "@/components/reui/code-block/code-block-highlight"
import { cn } from "@/lib/utils"

const CODE_LANGUAGES = [
  { value: "", label: "纯文本" },
  { value: "typescript", label: "TypeScript" },
  { value: "javascript", label: "JavaScript" },
  { value: "java", label: "Java" },
  { value: "go", label: "Go" },
  { value: "python", label: "Python" },
  { value: "rust", label: "Rust" },
  { value: "bash", label: "Bash / Shell" },
  { value: "sql", label: "SQL" },
  { value: "json", label: "JSON" },
  { value: "yaml", label: "YAML" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "markdown", label: "Markdown" },
  { value: "cpp", label: "C / C++" },
  { value: "docker", label: "Dockerfile" },
] as const

const BACKTICK_INPUT_RE = /^```([a-z0-9+#.-]*)[\s\n]$/
const TILDE_INPUT_RE = /^~~~([a-z0-9+#.-]*)[\s\n]$/
const SHIKI_PLUGIN_KEY = new PluginKey<DecorationSet>("shikiCodeBlock")
const CODE_EASE = [0.22, 1, 0.36, 1] as const
const CODE_SWAP = { duration: 0.15, ease: CODE_EASE }

const highlightedCache = new Map<string, CodeBlockLine[]>()

/** 将单个 codeBlock 节点的 Shiki 分词结果转换为 ProseMirror 行内高亮装饰。 */
function buildBlockDecorations(
  blockPos: number,
  text: string,
  lines: CodeBlockLine[]
): Decoration[] {
  const decorations: Decoration[] = []
  let offset = blockPos + 1
  const textEnd = blockPos + 1 + text.length

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const token of line.tokens) {
      const len = token.content.length
      if (len === 0) continue
      const from = offset
      const to = Math.min(offset + len, textEnd)
      offset += len
      if (!token.color && !token.colorDark && !token.fontStyle) continue
      const styles: string[] = []
      if (token.color) styles.push(`--cb-c:${token.color}`)
      if (token.colorDark) styles.push(`--cb-cd:${token.colorDark}`)
      if (token.fontStyle === "italic") styles.push("font-style:italic")
      if (token.fontStyle === "bold") styles.push("font-weight:600")
      if (token.fontStyle === "underline")
        styles.push("text-decoration:underline")
      if (from < to) {
        decorations.push(
          Decoration.inline(from, to, {
            class: "shiki-token",
            style: styles.join(";"),
          })
        )
      }
    }
    // 跳过换行符（\n 占 1 个文档位置）
    if (i < lines.length - 1) {
      offset += 1
    }
  }
  return decorations
}

/** 扫描文档中所有代码块，优先用缓存立即生成装饰，缺失的语言在后台异步高亮并刷新。 */
function buildDocDecorations(
  doc: PmNode,
  onAsyncReady?: () => void
): DecorationSet {
  const decorations: Decoration[] = []
  const pending: Promise<void>[] = []

  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return
    const rawLang =
      typeof node.attrs.language === "string" ? node.attrs.language : ""
    const resolved = resolveCodeBlockLanguage(rawLang)
    const text = node.textContent
    if (!resolved || !text) return

    const cacheKey = `${resolved}\0${text}`
    const cached = highlightedCache.get(cacheKey)
    if (cached) {
      decorations.push(...buildBlockDecorations(pos, text, cached))
    } else if (onAsyncReady) {
      pending.push(
        highlightCode(text, { language: resolved })
          .then((lines) => {
            highlightedCache.set(cacheKey, lines)
          })
          .catch(() => {
            // 高亮失败时保留纯文本渲染
          })
      )
    }
  })

  if (pending.length > 0 && onAsyncReady) {
    void Promise.all(pending).then(onAsyncReady)
  }

  return DecorationSet.create(doc, decorations)
}

function getLanguageLabel(lang: string): string {
  const normalized = lang.trim().toLowerCase()
  if (!normalized) return "纯文本"
  const matched = CODE_LANGUAGES.find(
    (item) =>
      item.value === normalized ||
      item.value === resolveCodeBlockLanguage(normalized)
  )
  return matched ? matched.label : normalized.toUpperCase()
}

/** 飞书风格交互式代码块节点视图：提供语言切换、自动换行与一键复制。 */
function CodeBlockNodeView({ node, editor, updateAttributes }: NodeViewProps) {
  const language =
    typeof node.attrs.language === "string" ? node.attrs.language : ""
  const [wrap, setWrap] = useState(false)
  const [copied, setCopied] = useState(false)

  const editable = editor.isEditable
  const label = getLanguageLabel(language)

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(node.textContent)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      toast.error("复制代码失败")
    }
  }

  return (
    <NodeViewWrapper
      as="div"
      data-type="code-block"
      className="group/code-block my-4 overflow-hidden rounded-xl border border-border/80"
    >
      {/* 顶部交互栏：窗口圆点、语言选择、换行切换、复制 */}
      <div
        contentEditable={false}
        className="code-block-header flex items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5 text-xs select-none"
      >
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-rose-400/75 dark:bg-rose-400/60" />
            <span className="size-2.5 rounded-full bg-amber-400/75 dark:bg-amber-400/60" />
            <span className="size-2.5 rounded-full bg-emerald-400/75 dark:bg-emerald-400/60" />
          </span>
          {editable ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    aria-label="选择代码语言"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-muted-foreground transition-colors outline-none hover:bg-background/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  />
                }
              >
                <Code2Icon className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
                <ChevronDownIcon
                  className="size-3 opacity-65"
                  aria-hidden="true"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="max-h-64 min-w-36">
                {CODE_LANGUAGES.map((item) => {
                  const active =
                    (item.value === "" && !language) ||
                    item.value === language ||
                    (item.value !== "" &&
                      item.value === resolveCodeBlockLanguage(language))
                  return (
                    <DropdownMenuItem
                      key={item.value || "plain"}
                      onClick={() => updateAttributes({ language: item.value })}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span>{item.label}</span>
                      {active && (
                        <CheckIcon
                          className="size-3 text-foreground"
                          aria-hidden="true"
                        />
                      )}
                    </DropdownMenuItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 font-medium text-muted-foreground">
              <Code2Icon className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={wrap ? "关闭自动换行" : "开启自动换行"}
            aria-pressed={wrap}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setWrap((prev) => !prev)}
            className={cn(
              "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              wrap
                ? "bg-background font-medium text-foreground ring-1 ring-border"
                : "text-muted-foreground hover:bg-background/80 hover:text-foreground"
            )}
          >
            <WrapTextIcon className="size-3" aria-hidden="true" />
            <span className="hidden sm:inline">换行</span>
          </button>
          <button
            type="button"
            aria-label="复制代码"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void copyCode()}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-muted-foreground transition-[color,background-color,scale] outline-none hover:bg-background/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:transition-none"
          >
            <AnimatePresence mode="wait" initial={false}>
              {copied ? (
                <motion.span
                  key="copied"
                  initial={{ opacity: 0, y: 2 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -2 }}
                  transition={CODE_SWAP}
                  className="inline-flex items-center gap-1"
                >
                  <CheckIcon
                    className="size-3 text-foreground"
                    aria-hidden="true"
                  />
                  <span>已复制</span>
                </motion.span>
              ) : (
                <motion.span
                  key="copy"
                  initial={{ opacity: 0, y: 2 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -2 }}
                  transition={CODE_SWAP}
                  className="inline-flex items-center gap-1"
                >
                  <CopyIcon className="size-3" aria-hidden="true" />
                  <span>复制</span>
                </motion.span>
              )}
            </AnimatePresence>
          </button>
        </div>
      </div>

      {/* 代码编辑区域 */}
      <pre
        className={cn(
          "m-0 bg-transparent px-4 py-3.5 text-[0.84rem] leading-[1.65]",
          wrap
            ? "break-words whitespace-pre-wrap"
            : "overflow-x-auto whitespace-pre"
        )}
      >
        <NodeViewContent className="block min-w-0 font-mono" />
      </pre>
    </NodeViewWrapper>
  )
}

/** 支持 Shiki 实时语法高亮与交互式顶栏的代码块扩展（兼容 tiptap-markdown）。 */
export const ShikiCodeBlock = Node.create({
  name: "codeBlock",
  content: "text*",
  marks: "",
  group: "block",
  code: true,
  defining: true,

  addAttributes() {
    return {
      language: {
        default: null,
        parseHTML: (element) => {
          const codeEl = element.firstElementChild
          const className = codeEl?.getAttribute("class") ?? ""
          const match = className.match(/language-([a-z0-9+#.-]+)/i)
          return match ? match[1] : null
        },
        rendered: false,
      },
    }
  },

  parseHTML() {
    return [{ tag: "pre", preserveWhitespace: "full" }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const lang =
      typeof node.attrs.language === "string" ? node.attrs.language : ""
    return [
      "pre",
      mergeAttributes(HTMLAttributes),
      ["code", { class: lang ? `language-${lang}` : undefined }, 0],
    ]
  },

  addCommands() {
    return {
      setCodeBlock:
        (attributes?: { language?: string }) =>
        ({ commands }) =>
          commands.setNode(this.name, attributes),
      toggleCodeBlock:
        (attributes?: { language?: string }) =>
        ({ commands }) =>
          commands.toggleNode(this.name, "paragraph", attributes),
    }
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Alt-c": () => this.editor.commands.toggleCodeBlock(),
      Tab: () => {
        if (!this.editor.isActive(this.name)) return false
        return this.editor.commands.insertContent("  ")
      },
      Backspace: () => {
        const { empty, $anchor } = this.editor.state.selection
        const isAtStart = $anchor.pos === 1
        if (!empty || $anchor.parent.type.name !== this.name) return false
        if (isAtStart || !$anchor.parent.textContent.length) {
          return this.editor.commands.clearNodes()
        }
        return false
      },
      Enter: () => {
        const { state } = this.editor
        const { selection } = state
        const { $from, empty } = selection
        if (!empty || $from.parent.type.name !== this.name) return false
        const isAtEnd = $from.parentOffset === $from.parent.nodeSize - 2
        const endsWithDoubleNewline = $from.parent.textContent.endsWith("\n\n")
        if (!isAtEnd || !endsWithDoubleNewline) return false
        return this.editor
          .chain()
          .command(({ tr }) => {
            tr.delete($from.pos - 2, $from.pos)
            return true
          })
          .exitCode()
          .run()
      },
    }
  },

  addInputRules() {
    return [
      textblockTypeInputRule({
        find: BACKTICK_INPUT_RE,
        type: this.type,
        getAttributes: (match) => ({ language: match[1] || "" }),
      }),
      textblockTypeInputRule({
        find: TILDE_INPUT_RE,
        type: this.type,
        getAttributes: (match) => ({ language: match[1] || "" }),
      }),
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockNodeView)
  },

  addProseMirrorPlugins() {
    const editorRef = this.editor
    return [
      new Plugin({
        key: SHIKI_PLUGIN_KEY,
        state: {
          init: (_, { doc }) =>
            buildDocDecorations(doc, () => {
              if (!editorRef.isDestroyed) {
                editorRef.view.dispatch(
                  editorRef.state.tr.setMeta(SHIKI_PLUGIN_KEY, "refresh")
                )
              }
            }),
          apply: (tr, oldSet, _oldState, newState) => {
            if (tr.getMeta(SHIKI_PLUGIN_KEY) === "refresh" || tr.docChanged) {
              return buildDocDecorations(newState.doc, () => {
                if (!editorRef.isDestroyed) {
                  editorRef.view.dispatch(
                    editorRef.state.tr.setMeta(SHIKI_PLUGIN_KEY, "refresh")
                  )
                }
              })
            }
            return oldSet.map(tr.mapping, tr.doc)
          },
        },
        props: {
          decorations(state) {
            return SHIKI_PLUGIN_KEY.getState(state)
          },
        },
      }),
    ]
  },
})
