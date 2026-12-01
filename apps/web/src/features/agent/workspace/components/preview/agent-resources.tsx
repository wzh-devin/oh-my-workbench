import { Fragment } from "react"
import { Button as ResourceButton } from "@base-ui/react/button"
import { FileDiffIcon, GlobeIcon, WrenchIcon } from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import {
  getAgentResources,
  type AgentRepositoryChanges,
} from "../../model/resources"
import type { AgentReference, AgentSession } from "../../model/agent-state"

const resourceRowClassName =
  "flex min-w-0 items-center gap-2 py-1 text-left text-sm leading-5 font-normal text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:underline"
const resourceIconClassName =
  "flex size-4.5 shrink-0 items-center justify-center"

/** 按来源、产出和仓库变更展示资料，三类内容沿用各自打开行为。 */
export function AgentResources({
  session,
  onPreview,
  onOpenDocument,
  onOpenChanges,
  onClose,
}: {
  session: AgentSession
  onPreview: (reference: AgentReference) => void
  onOpenDocument: () => void
  onOpenChanges: (repository: AgentRepositoryChanges) => void
  onClose: () => void
}) {
  const { sources, outputs, repositories } = getAgentResources(session)
  return (
    <Card role="region" aria-label="会话资料" className="shrink-0">
      {!repositories.length && (
        <CardHeader>
          <CardDescription className="truncate" title={session.title}>
            {session.title}
          </CardDescription>
        </CardHeader>
      )}
      <CardContent>
        <div className="flex min-w-0 flex-col gap-3">
          {repositories.map((repository, index) => (
            <Fragment key={repository.path}>
              <section
                className="flex min-w-0 flex-col gap-2"
                aria-label={`${repository.name} Git变更`}
              >
                <h2
                  className="truncate text-sm text-muted-foreground"
                  title={repository.path}
                >
                  {repository.name}
                </h2>
                <ResourceButton
                  type="button"
                  data-slot="resource-row"
                  className={resourceRowClassName}
                  aria-label={`查看${repository.name}的代码变更`}
                  title={`${repository.files.length} 个文件`}
                  onClick={() => onOpenChanges(repository)}
                >
                  <span className={resourceIconClassName} aria-hidden="true">
                    <FileDiffIcon className="size-4.5" />
                  </span>
                  <span className="min-w-0 flex-1 text-left">变更</span>
                  <span className="text-xs text-muted-foreground">
                    {repository.files.length} 个文件
                  </span>
                  <span className="text-xs text-green-600 tabular-nums dark:text-green-400">
                    +{repository.additions}
                  </span>
                  <span className="text-xs text-red-600 tabular-nums dark:text-red-400">
                    -{repository.deletions}
                  </span>
                </ResourceButton>
              </section>
              {(index < repositories.length - 1 ||
                sources.length > 0 ||
                outputs.length > 0) && <Separator />}
            </Fragment>
          ))}
          {sources.length > 0 && (
            <section className="flex min-w-0 flex-col gap-2" aria-label="来源">
              <h2 className="text-xs font-medium text-muted-foreground">
                来源
              </h2>
              {sources.map((source) =>
                source.kind === "file" ? (
                  <ResourceButton
                    key={source.reference.id}
                    type="button"
                    data-slot="resource-row"
                    className={resourceRowClassName}
                    title={source.reference.name}
                    onClick={() => onPreview(source.reference)}
                  >
                    <span className={resourceIconClassName} aria-hidden="true">
                      <FileTypeIcon
                        file={{ name: source.reference.name, type: "" }}
                      />
                    </span>
                    <span className="truncate">{source.reference.name}</span>
                  </ResourceButton>
                ) : (
                  <a
                    key={source.href}
                    href={source.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={source.href}
                    data-slot="resource-row"
                    className={resourceRowClassName}
                  >
                    <span className={resourceIconClassName} aria-hidden="true">
                      {source.kind === "web" ? (
                        <GlobeIcon className="size-4.5" />
                      ) : (
                        <WrenchIcon className="size-4.5" />
                      )}
                    </span>
                    <span className="truncate">{source.title}</span>
                  </a>
                )
              )}
            </section>
          )}
          {sources.length > 0 && outputs.length > 0 && <Separator />}
          {outputs.length > 0 && (
            <section className="flex min-w-0 flex-col gap-2" aria-label="产出">
              <h2 className="text-xs font-medium text-muted-foreground">
                产出
              </h2>
              {outputs.map((output) => (
                <ResourceButton
                  key={output.name}
                  type="button"
                  data-slot="resource-row"
                  className={resourceRowClassName}
                  onClick={onOpenDocument}
                >
                  <span className={resourceIconClassName} aria-hidden="true">
                    <FileTypeIcon file={{ name: output.name, type: "" }} />
                  </span>
                  <span className="truncate">{output.name}</span>
                </ResourceButton>
              ))}
            </section>
          )}
          {!sources.length && !outputs.length && !repositories.length && (
            <div className="flex flex-col gap-3 text-sm text-muted-foreground">
              <p>暂无资料</p>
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
        </div>
      </CardContent>
    </Card>
  )
}
