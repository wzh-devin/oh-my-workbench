import { Fragment, useRef, useState } from "react"
import {
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileDiffIcon,
  ListTreeIcon,
  PencilIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { MarkdownPreview } from "@/features/notes/components/editor/markdown-preview"
import {
  Artifact,
  ArtifactAction,
  ArtifactActions,
  ArtifactClose,
  ArtifactContent,
  ArtifactHeader,
} from "@/components/ai-elements/artifact"
import { useIsMobile } from "@/hooks/use-mobile"
import { useAgentWorkspace } from "../../hooks/agent-provider"
import { AgentFilePreview } from "./agent-file-preview"
import { AgentFilesNavigation, AgentFilesPane } from "./agent-files-navigation"
import { getAgentResources, getPreviewFiles } from "../../model/resources"
import { parsePlanMarkdown } from "../chat/agent-plan-message"

/** 文件预览与计划文档编辑；文件树、复制和下载均指向当前显示的快照。 */
export function DocumentWorkspace({ onClose }: { onClose?: () => void }) {
  const {
    active,
    dispatch,
    previewReference,
    setDocumentOpen,
    openPreview,
    openChanges,
  } = useAgentWorkspace()
  const [filesOpen, setFilesOpen] = useState(false)
  const [previewOnly, setPreviewOnly] = useState(false)
  const filesToggle = useRef<HTMLButtonElement>(null)
  const mobile = useIsMobile()
  const file = previewReference?.kind === "file" ? previewReference : null
  const document = file ?? active?.document
  if (!document || !active) return null
  const planMessageId = file?.id.startsWith("plan:") ? file.id.slice(5) : null
  const planMessage = planMessageId
    ? active.messages.find((item) => item.id === planMessageId)
    : null
  const canEditPlan = Boolean(planMessage?.plan)
  const path = file?.name ?? active.document?.path ?? `outputs/${document.name}`
  const files = getPreviewFiles(active)
  const repository = getAgentResources(active).repositories.find((repo) =>
    repo.files.some((entry) => entry.newFile.name === document.name)
  )
  const close = onClose ?? (() => setDocumentOpen(false))
  const updatePlanContent = (value: string) => {
    if (!planMessage?.plan || !file) return
    const nextPlan = parsePlanMarkdown(value, planMessage.plan)
    dispatch({
      type: "updatePlan",
      id: active.id,
      messageId: planMessage.id,
      plan: nextPlan,
    })
    openPreview({
      id: file.id,
      kind: "file",
      name: `${nextPlan.title}.md`,
      content: value,
    })
  }
  const select = (path: string) => {
    const selected = files.find((entry) => entry.path === path)
    if (!selected) return
    openPreview(selected.reference)
    if (mobile) setFilesOpen(false)
    if (mobile) filesToggle.current?.focus()
  }
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([document.content], { type: "text/plain;charset=utf-8" })
    )
    const anchor = window.document.createElement("a")
    anchor.href = url
    anchor.download = document.name.split(/[/\\]/).pop() || document.name
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(document.content)
      toast.success("已复制文档")
    } catch {
      toast.error("复制失败，请使用下载")
    }
  }
  const isImage = Boolean(file?.mediaType?.startsWith("image/") && file.previewUrl)
  const preview =
    canEditPlan && !previewOnly ? (
      <textarea
        aria-label="编辑计划 Markdown 内容"
        value={document.content}
        maxLength={40000}
        onChange={(event) => updatePlanContent(event.target.value)}
        className="min-h-0 flex-1 resize-none border-0 bg-transparent p-5 font-mono text-sm leading-relaxed text-foreground focus:outline-none"
      />
    ) : isImage && file?.previewUrl ? (
    <div className="flex items-center justify-center p-4">
      <img
        src={file.previewUrl}
        alt={file.name}
        className="max-h-full max-w-full rounded-md border border-border object-contain"
      />
    </div>
  ) : document.content ? (
    /\.md$/i.test(document.name) ? (
      <MarkdownPreview markdown={document.content} title={document.name} live />
    ) : (
      <AgentFilePreview
        file={{ name: document.name, contents: document.content }}
      />
    )
  ) : (
    <div className="flex flex-col items-center gap-3 p-6 text-sm text-muted-foreground">
      <p>文档为空</p>
      <Button type="button" variant="outline" size="sm" onClick={close}>
        返回对话
      </Button>
    </div>
  )
  return (
    <Artifact role="region" aria-label="文件预览">
      <ArtifactHeader>
        <Breadcrumb
          aria-label="文件路径"
          title={path}
          className="min-w-0 flex-1 overflow-hidden"
        >
          <BreadcrumbList className="flex-nowrap">
            {path.split(/[/\\]/).map((part, index, parts) => (
              <Fragment key={index}>
                {index > 0 && <BreadcrumbSeparator />}
                <BreadcrumbItem className="min-w-0">
                  {index === parts.length - 1 ? (
                    <BreadcrumbPage className="truncate">{part}</BreadcrumbPage>
                  ) : (
                    <span className="truncate">{part}</span>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
        <ArtifactActions>
          {canEditPlan && (
            <ArtifactAction
              icon={previewOnly ? PencilIcon : EyeIcon}
              label={previewOnly ? "切换编辑" : "切换预览"}
              onClick={() => setPreviewOnly((value) => !value)}
            />
          )}
          {repository && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="显示更改"
              onClick={() => openChanges(repository, document.name)}
            >
              <FileDiffIcon aria-hidden="true" />
              <span className="hidden sm:inline">显示更改</span>
            </Button>
          )}
          <Button
            ref={filesToggle}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={filesOpen ? "收起文件树" : "展开文件树"}
            aria-expanded={filesOpen}
            onClick={() => setFilesOpen(!filesOpen)}
          >
            <ListTreeIcon aria-hidden="true" />
          </Button>
          <ArtifactAction
            icon={CopyIcon}
            label="复制文档"
            onClick={() => void copy()}
          />
          <ArtifactAction
            icon={DownloadIcon}
            label="下载文档"
            onClick={download}
          />
          <ArtifactClose aria-label="关闭预览" onClick={close} />
        </ArtifactActions>
      </ArtifactHeader>
      <ArtifactContent>
        <div className="flex min-h-0 min-w-0 flex-1">
          {(!mobile || !filesOpen) && (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
              {preview}
            </div>
          )}
          <AgentFilesPane open={filesOpen} mobile={mobile} label="文件导航">
            <AgentFilesNavigation
              files={files}
              selectedPath={path.replaceAll("\\", "/")}
              onSelect={select}
              label="所有文件"
            />
          </AgentFilesPane>
        </div>
      </ArtifactContent>
    </Artifact>
  )
}
