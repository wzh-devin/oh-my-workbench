import { useMemo, useRef, useState } from "react"
import { FileDiffIcon, ListTreeIcon } from "lucide-react"
import {
  Artifact,
  ArtifactClose,
  ArtifactContent,
  ArtifactHeader,
  ArtifactTitle,
} from "@/components/ai-elements/artifact"
import { Button } from "@/components/ui/button"
import { useIsMobile } from "@/hooks/use-mobile"
import { AgentFilePreview } from "./agent-file-preview"
import { AgentFilesNavigation, AgentFilesPane } from "./agent-files-navigation"
import { getChangedFiles } from "./agent-changes-data"
import type { AgentRepositoryChanges } from "./agent-resources-data"
import type { FileContents } from "@pierre/diffs"

/** 仓库差异按文件选择展示；过滤只作用于导航，不执行Git或修改快照。 */
export function AgentChangesPreview({
  repository,
  onClose,
  onOpenFile,
  initialPath,
}: {
  repository: AgentRepositoryChanges
  onClose: () => void
  onOpenFile?: (file: FileContents) => void
  initialPath?: string
}) {
  const files = useMemo(
    () => getChangedFiles(repository.files),
    [repository.files]
  )
  const [selectedPath, setSelectedPath] = useState(
    initialPath ?? files[0]?.path
  )
  const [filesOpen, setFilesOpen] = useState(false)
  const filesToggle = useRef<HTMLButtonElement>(null)
  const mobile = useIsMobile()
  const selected = files.find((file) => file.path === selectedPath) ?? files[0]
  const select = (path: string) => {
    setSelectedPath(path)
    if (mobile) setFilesOpen(false)
    if (mobile) filesToggle.current?.focus()
  }
  return (
    <Artifact role="region" aria-label="代码变更">
      <ArtifactHeader>
        <FileDiffIcon
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <ArtifactTitle className="min-w-0 flex-1">变更</ArtifactTitle>
        <ArtifactClose aria-label="关闭变更" onClick={onClose} />
      </ArtifactHeader>
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <span className="text-sm">未提交</span>
        <span className="text-xs text-green-600 tabular-nums dark:text-green-400">
          +{repository.additions}
        </span>
        <span className="text-xs text-red-600 tabular-nums dark:text-red-400">
          -{repository.deletions}
        </span>
        <span
          className="ml-auto min-w-0 truncate text-xs text-muted-foreground"
          title={repository.path}
        >
          {repository.name}
        </span>
        <Button
          ref={filesToggle}
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={filesOpen ? "收起变更文件树" : "展开变更文件树"}
          aria-expanded={filesOpen}
          onClick={() => setFilesOpen(!filesOpen)}
        >
          <ListTreeIcon aria-hidden="true" />
        </Button>
      </div>
      <ArtifactContent>
        <div className="flex min-h-0 flex-1">
          {(!mobile || !filesOpen) && (
            <section
              key={selected?.path ?? "empty"}
              className="min-h-0 min-w-0 flex-1 animate-in overflow-auto duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none"
              aria-label="文件差异详情"
            >
              {selected ? (
                <AgentFilePreview
                  oldFile={selected.oldFile}
                  newFile={selected.newFile}
                  presentation="panel"
                  onOpenFile={onOpenFile}
                />
              ) : (
                <div className="flex flex-col gap-3 p-4 text-sm text-muted-foreground">
                  <p>暂无代码变更</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onClose}
                  >
                    返回对话
                  </Button>
                </div>
              )}
            </section>
          )}
          <AgentFilesPane open={filesOpen} mobile={mobile} label="变更文件导航">
            <AgentFilesNavigation
              files={files}
              selectedPath={selected?.path}
              onSelect={select}
              label="已更改的文件"
            />
          </AgentFilesPane>
        </div>
      </ArtifactContent>
    </Artifact>
  )
}
