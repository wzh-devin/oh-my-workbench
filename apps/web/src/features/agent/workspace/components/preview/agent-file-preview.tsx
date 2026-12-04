import {
  File,
  MultiFileDiff,
  type FileContents,
  type FileDiffMetadata,
} from "@pierre/diffs/react"
import { FileCodeIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useTheme } from "next-themes"
import { toast } from "sonner"
import {
  CodeBlockActions,
  CodeBlockContainer,
  CodeBlockCopyButton,
  CodeBlockFilename,
  CodeBlockHeader,
} from "@/components/ai-elements/code-block"

type AgentFilePreviewProps = (
  { file: FileContents } | { oldFile: FileContents; newFile: FileContents }
) & {
  presentation?: "inline" | "panel"
  onOpenFile?: (file: FileContents) => void
}

/** 文件预览复用内容渲染，执行记录保留编辑差异与复制。 */
export function AgentFilePreview(props: AgentFilePreviewProps) {
  const { resolvedTheme } = useTheme()
  const file = "file" in props ? props.file : props.newFile
  const panel = props.presentation === "panel"
  const options = {
    theme: { light: "github-light", dark: "github-dark" },
    themeType: resolvedTheme === "dark" ? "dark" : "light",
    overflow: "scroll",
    stickyHeader: !panel,
  } as const
  const renderHeader = (metadata: FileContents | FileDiffMetadata) => (
    <CodeBlockHeader>
      <div className="flex min-w-0 items-center gap-2">
        <CodeBlockFilename className="truncate" title={metadata.name}>
          {panel ? metadata.name : metadata.name.split(/[/\\]/).pop()}
        </CodeBlockFilename>
        {"hunks" in metadata && (
          <>
            <span
              className="shrink-0 tabular-nums"
              style={{ color: "var(--diffs-addition-base)" }}
            >
              +
              {metadata.hunks.reduce(
                (count, hunk) => count + hunk.additionLines,
                0
              )}
            </span>
            <span
              className="shrink-0 tabular-nums"
              style={{ color: "var(--diffs-deletion-base)" }}
            >
              -
              {metadata.hunks.reduce(
                (count, hunk) => count + hunk.deletionLines,
                0
              )}
            </span>
          </>
        )}
      </div>
      <CodeBlockActions>
        {props.onOpenFile && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`查看文件 ${file.name}`}
            onClick={() =>
              props.onOpenFile?.(
                file.contents ? file : "oldFile" in props ? props.oldFile : file
              )
            }
          >
            <FileCodeIcon aria-hidden="true" />
          </Button>
        )}
        <CodeBlockCopyButton
          code={file.contents}
          size="icon-xs"
          onError={() => toast.error("复制失败，请重试")}
        />
      </CodeBlockActions>
    </CodeBlockHeader>
  )
  const viewerProps = {
    className: panel
      ? "block min-w-0 [--diffs-font-family:var(--font-mono)] [--diffs-font-size:14px] [--diffs-line-height:24px]"
      : "block min-w-0 [--diffs-font-family:var(--font-mono)] [--diffs-font-size:12px] [--diffs-line-height:24px]",
    renderCustomHeader: renderHeader,
  }

  if ("file" in props) {
    return (
      <div
        className="min-w-0"
        role="region"
        aria-label={`${file.name} 文件内容`}
      >
        <File
          file={file}
          options={{ ...options, disableFileHeader: true }}
          className={viewerProps.className}
        />
      </div>
    )
  }

  const diff = (
    <MultiFileDiff
      oldFile={props.oldFile}
      newFile={props.newFile}
      options={{
        ...options,
        diffStyle: "unified",
        diffIndicators: "bars",
        hunkSeparators: panel ? "line-info" : "simple",
      }}
      {...viewerProps}
    />
  )
  return panel ? (
    <div role="region" aria-label={`${file.name} 文件差异`} className="min-w-0">
      {diff}
    </div>
  ) : (
    <CodeBlockContainer
      language="diff"
      role="region"
      aria-label={`${file.name} 文件差异`}
    >
      {/* 对话内联 Diff 限制最大可视高度并允许内部滚动，避免长文件撑爆聊天流。 */}
      <div className="max-h-64 min-w-0 overflow-y-auto">{diff}</div>
    </CodeBlockContainer>
  )
}
