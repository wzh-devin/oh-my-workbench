import {
  createContext,
  useContext,
  useMemo,
  useState,
  type AnchorHTMLAttributes,
  type ComponentProps,
  type ReactNode,
} from "react"
import { cjk } from "@streamdown/cjk"
import { createCodePlugin } from "@streamdown/code"
import { createMathPlugin } from "@streamdown/math"
import { createMermaidPlugin } from "@streamdown/mermaid"
import { useTheme } from "next-themes"
import {
  defaultComponents,
  defaultRehypePlugins,
  type StreamdownProps,
} from "streamdown"
import { toast } from "sonner"
import { cn } from "cn"
import { MessageResponse } from "@/components/ai-elements/message"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import { Spinner } from "@/components/ui/spinner"
import { workspaceApi } from "../../api/workspace-api"
import type { AgentReference } from "../../model/agent-state"
import {
  parseWorkspaceFileHref,
  rewriteFileHref,
  toWorkspaceRelativePath,
  WORKSPACE_LINK_ORIGIN,
  type ParsedFileLink,
} from "../../model/file-link"
import styles from "../../styles/agent-markdown.module.css"

type HastNode = {
  type?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** 递归遍历 HAST 树，将安全的 file:// 链接改写为内部占位域名以通过 Streamdown 校验。 */
function visitElementLinks(node: HastNode) {
  if (
    node.type === "element" &&
    node.tagName === "a" &&
    node.properties &&
    typeof node.properties.href === "string"
  ) {
    node.properties.href = rewriteFileHref(node.properties.href)
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      visitElementLinks(child)
    }
  }
}

function rehypeRewriteFileLinks() {
  return (tree: HastNode) => {
    visitElementLinks(tree)
  }
}

/** 保留 Streamdown 默认 sanitize + harden 防护，仅放行相对路径与已改写的 file:// 文件链接。 */
const AGENT_REHYPE_PLUGINS: NonNullable<StreamdownProps["rehypePlugins"]> =
  (() => {
    const hardenEntry = defaultRehypePlugins.harden
    const hardenWithOrigin = Array.isArray(hardenEntry)
      ? [
          hardenEntry[0],
          {
            ...(hardenEntry[1] as Record<string, unknown>),
            defaultOrigin: WORKSPACE_LINK_ORIGIN,
          },
        ]
      : hardenEntry
    return [
      rehypeRewriteFileLinks,
      defaultRehypePlugins.sanitize,
      hardenWithOrigin,
    ] as NonNullable<StreamdownProps["rehypePlugins"]>
  })()

type AgentFileLinkContextValue = {
  workspaceId?: string
  knownFiles: ReadonlyMap<string, string>
  filePaths?: ReadonlySet<string>
  onPreview: (reference: AgentReference) => void
}

const AgentFileLinkContext = createContext<AgentFileLinkContextValue | null>(
  null
)

/** 为会话内的所有 Markdown 渲染器提供共享文件缓存与工作区上下文。 */
export function AgentMarkdownProvider({
  workspaceId,
  knownFiles,
  filePaths,
  onPreview,
  children,
}: {
  workspaceId?: string
  knownFiles: ReadonlyMap<string, string>
  filePaths?: ReadonlySet<string>
  onPreview: (reference: AgentReference) => void
  children: ReactNode
}) {
  const value = useMemo<AgentFileLinkContextValue>(
    () => ({
      workspaceId,
      knownFiles,
      filePaths,
      onPreview,
    }),
    [workspaceId, knownFiles, filePaths, onPreview]
  )
  return (
    <AgentFileLinkContext.Provider value={value}>
      {children}
    </AgentFileLinkContext.Provider>
  )
}

function AgentFileLink({
  file,
  children,
}: {
  file: ParsedFileLink
  children?: ReactNode
}) {
  const ctx = useContext(AgentFileLinkContext)
  const [loading, setLoading] = useState(false)
  const relPath = toWorkspaceRelativePath(file)

  const openInRightPanel = async () => {
    if (!ctx || loading) return
    const cached =
      ctx.knownFiles.get(relPath) ??
      ctx.knownFiles.get(file.path) ??
      ctx.knownFiles.get(`./${relPath}`)
    if (cached !== undefined) {
      ctx.onPreview({
        id: `file:${relPath}`,
        kind: "file",
        name: relPath,
        content: cached,
      })
      return
    }
    if (!ctx.workspaceId) {
      toast.error("当前会话未关联工作区，无法读取文件内容")
      return
    }
    setLoading(true)
    try {
      const content = await workspaceApi.readFile(ctx.workspaceId, relPath)
      ctx.onPreview({
        id: `file:${relPath}`,
        kind: "file",
        name: relPath,
        content,
      })
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : `读取 ${relPath} 失败`
      )
    } finally {
      setLoading(false)
    }
  }

  const lineBadge =
    file.line !== undefined
      ? file.endLine && file.endLine !== file.line
        ? `:${file.line}-${file.endLine}`
        : `:${file.line}`
      : null

  return (
    <button
      type="button"
      disabled={loading}
      title={relPath}
      onClick={() => void openInRightPanel()}
      className={cn(
        "inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded px-0.5 align-baseline font-medium text-blue-600 transition-colors hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 dark:text-blue-400"
      )}
    >
      {loading ? (
        <Spinner aria-label="正在加载文件" className="size-3.5 shrink-0" />
      ) : (
        <FileTypeIcon file={{ name: file.path, type: "" }} size="mini" />
      )}
      {/* 使用文件名的文字基线，避免前面的图标抬高整个行内链接。 */}
      <span className="self-baseline truncate">
        {children || file.displayName}
      </span>
      {lineBadge && (
        <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
          {lineBadge}
        </span>
      )}
    </button>
  )
}

const AgentLinkLabelContext = createContext(false)

/** 仅将已读写文件的行内代码接到原文件按钮；代码块和链接标签继续用 Streamdown 默认呈现。 */
function AgentMarkdownCode(
  props: ComponentProps<typeof defaultComponents.code>
) {
  const ctx = useContext(AgentFileLinkContext)
  const isLinkLabel = useContext(AgentLinkLabelContext)
  if (
    !isLinkLabel &&
    !("data-block" in props) &&
    typeof props.children === "string"
  ) {
    const path = toWorkspaceRelativePath({
      path: props.children,
      displayName: props.children,
    })
    if (ctx?.filePaths?.has(path)) {
      return (
        <AgentFileLink file={{ path, displayName: props.children }}>
          {props.children}
        </AgentFileLink>
      )
    }
  }
  return <defaultComponents.code {...props} />
}

function AgentMarkdownAnchor({
  href,
  children,
  className,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) {
  const file = parseWorkspaceFileHref(href)
  // 链接文字可能本身使用行内代码，不能再嵌套一个文件按钮。
  const label = (
    <AgentLinkLabelContext.Provider value={true}>
      {children}
    </AgentLinkLabelContext.Provider>
  )
  if (file) {
    return <AgentFileLink file={file}>{label}</AgentFileLink>
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "font-medium text-blue-600 underline-offset-4 hover:underline dark:text-blue-400",
        className
      )}
      {...props}
    >
      {label}
    </a>
  )
}

const AGENT_MARKDOWN_COMPONENTS: StreamdownProps["components"] = {
  a: AgentMarkdownAnchor,
  code: AgentMarkdownCode,
}

const MERMAID_BASE_CONFIG = {
  fontFamily: '"Inter Variable", -apple-system, BlinkMacSystemFont, sans-serif',
  flowchart: {
    curve: "basis" as const,
    nodeSpacing: 42,
    rankSpacing: 48,
    padding: 14,
    htmlLabels: true,
  },
  sequence: {
    actorMargin: 44,
    messageMargin: 36,
    boxMargin: 10,
    mirrorActors: true,
    useMaxWidth: true,
  },
}

const LIGHT_MERMAID_CONFIG = {
  ...MERMAID_BASE_CONFIG,
  theme: "base" as const,
  themeVariables: {
    fontSize: "13px",
    background: "#ffffff",
    primaryColor: "#f8fafc",
    primaryBorderColor: "#94a3b8",
    primaryTextColor: "#0f172a",
    secondaryColor: "#eff6ff",
    secondaryBorderColor: "#60a5fa",
    secondaryTextColor: "#1e3a8a",
    tertiaryColor: "#f1f5f9",
    tertiaryBorderColor: "#cbd5e1",
    tertiaryTextColor: "#334155",
    lineColor: "#475569",
    textColor: "#0f172a",
    mainBkg: "#f8fafc",
    nodeBorder: "#94a3b8",
    clusterBkg: "#f8fafc",
    clusterBorder: "#cbd5e1",
    edgeLabelBackground: "#ffffff",
    actorBkg: "#f8fafc",
    actorBorder: "#94a3b8",
    actorTextColor: "#0f172a",
    actorLineColor: "#cbd5e1",
    signalColor: "#334155",
    signalTextColor: "#0f172a",
    labelBoxBkgColor: "#f8fafc",
    labelBoxBorderColor: "#cbd5e1",
    labelTextColor: "#334155",
    noteBkgColor: "#fefce8",
    noteBorderColor: "#facc15",
    noteTextColor: "#713f12",
    sequenceNumberColor: "#ffffff",
  },
}

const LIGHT_MERMAID_OPTIONS: NonNullable<StreamdownProps["mermaid"]> = {
  config: LIGHT_MERMAID_CONFIG,
}

const DARK_MERMAID_OPTIONS: NonNullable<StreamdownProps["mermaid"]> = {
  config: {
    ...MERMAID_BASE_CONFIG,
    theme: "base",
    themeVariables: {
      fontSize: "13px",
      background: "#171717",
      primaryColor: "#1e293b",
      primaryBorderColor: "#64748b",
      primaryTextColor: "#f8fafc",
      secondaryColor: "#172554",
      secondaryBorderColor: "#3b82f6",
      secondaryTextColor: "#dbeafe",
      tertiaryColor: "#0f172a",
      tertiaryBorderColor: "#334155",
      tertiaryTextColor: "#cbd5e1",
      lineColor: "#94a3b8",
      textColor: "#f8fafc",
      mainBkg: "#1e293b",
      nodeBorder: "#64748b",
      clusterBkg: "#0f172a",
      clusterBorder: "#334155",
      edgeLabelBackground: "#171717",
      actorBkg: "#1e293b",
      actorBorder: "#64748b",
      actorTextColor: "#f8fafc",
      actorLineColor: "#334155",
      signalColor: "#cbd5e1",
      signalTextColor: "#f8fafc",
      labelBoxBkgColor: "#1e293b",
      labelBoxBorderColor: "#475569",
      labelTextColor: "#e2e8f0",
      noteBkgColor: "#422006",
      noteBorderColor: "#ca8a04",
      noteTextColor: "#fef9c3",
      sequenceNumberColor: "#0f172a",
    },
  },
}

const AGENT_MARKDOWN_PLUGINS: NonNullable<StreamdownProps["plugins"]> = {
  code: createCodePlugin({ themes: ["github-light", "github-dark"] }),
  mermaid: createMermaidPlugin({
    config: LIGHT_MERMAID_CONFIG,
  }),
  math: createMathPlugin({ singleDollarTextMath: true }),
  cjk,
}

const AGENT_MARKDOWN_CONTROLS: NonNullable<StreamdownProps["controls"]> = {
  code: true,
  table: true,
  mermaid: {
    copy: true,
    download: true,
    fullscreen: true,
    panZoom: true,
  },
}

/** 面向 Agent 对话的 Markdown 渲染器：集成 Shiki 高亮、Mermaid 交互图表、KaTeX 公式、CJK 排版与工作区文件预览链接。 */
export function AgentMarkdown({
  children,
  className,
  mode = "static",
}: {
  children: string
  className?: string
  mode?: StreamdownProps["mode"]
}) {
  const { resolvedTheme } = useTheme()
  const mermaidOptions =
    resolvedTheme === "dark" ? DARK_MERMAID_OPTIONS : LIGHT_MERMAID_OPTIONS

  return (
    <MessageResponse
      mode={mode}
      className={cn(styles.markdown, className)}
      plugins={AGENT_MARKDOWN_PLUGINS}
      controls={AGENT_MARKDOWN_CONTROLS}
      mermaid={mermaidOptions}
      rehypePlugins={AGENT_REHYPE_PLUGINS}
      components={AGENT_MARKDOWN_COMPONENTS}
    >
      {children}
    </MessageResponse>
  )
}
