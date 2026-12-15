import { Fragment } from "react"
import { Button as ResourceButton } from "@base-ui/react/button"
import { FileDiffIcon, GlobeIcon, TerminalIcon, WrenchIcon } from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/reui/badge"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import {
  getAgentResources,
  projectMessageReferences,
  type AgentRepositoryChanges,
} from "../../model/resources"
import type { AgentReference, AgentSession } from "../../model/agent-state"
import type { ChatMessage } from "../../api/chat-api"
import { workspaceApi, type WorkspaceService } from "../../api/workspace-api"
import { SERVICE_STATUS_META, ServiceActions } from "./agent-service-details"

const resourceRowClassName =
  "flex min-w-0 items-center gap-2 py-1 text-left text-sm leading-5 font-normal text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:underline"
const resourceIconClassName =
  "flex size-4.5 shrink-0 items-center justify-center"

/** Groups the current conversation's resources and workspace service summaries in a compact card. */
export function AgentResources({
  session,
  workspaceId,
  liveMessages,
  services,
  servicesError,
  onRefreshServices,
  onKillService,
  onPreview,
  onOpenDocument,
  onOpenChanges,
  onOpenService,
  onClose,
}: {
  session: AgentSession
  workspaceId?: string
  liveMessages?: readonly ChatMessage[]
  services: readonly WorkspaceService[]
  servicesError?: string
  onRefreshServices: () => void
  onKillService: (jobId: string) => void
  onPreview: (reference: AgentReference) => void
  onOpenDocument: () => void
  onOpenChanges: (repository: AgentRepositoryChanges) => void
  onOpenService: (service: WorkspaceService) => void
  onClose: () => void
}) {
  const liveReferences = liveMessages?.flatMap((message) =>
    projectMessageReferences(message.id, message.parts, workspaceId)
  )
  const { sources, outputs, repositories } = getAgentResources(
    session,
    [],
    liveReferences
  )
  const hasResources = Boolean(
    sources.length || outputs.length || repositories.length
  )
  const empty = !hasResources && !services.length
  return (
    <Card size="sm" role="region" aria-label="会话资料" className="shrink-0">
      {empty && (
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
                className="flex min-w-0 flex-col gap-1.5"
                aria-label={`${repository.name} Git变更`}
              >
                <h2
                  className="truncate text-xs font-medium text-muted-foreground"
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
            <section
              className="flex min-w-0 flex-col gap-1.5"
              aria-label="来源"
            >
              <h2 className="text-xs font-medium text-muted-foreground">
                来源
              </h2>
              {sources.map((source) => {
                if (source.kind === "file") {
                  const { reference } = source
                  const binary = /\.(xlsx|docx|pptx|pdf)$/i.test(reference.name)
                  const content = (
                    <>
                      <span
                        className={resourceIconClassName}
                        aria-hidden="true"
                      >
                        <FileTypeIcon
                          file={{
                            name: reference.name,
                            type: reference.mediaType ?? "",
                          }}
                        />
                      </span>
                      <span className="truncate">{reference.name}</span>
                    </>
                  )
                  return binary && workspaceId && reference.workspacePath ? (
                    <a
                      key={reference.id}
                      href={workspaceApi.rawFileUrl(
                        workspaceId,
                        reference.workspacePath
                      )}
                      download={reference.name}
                      title={reference.name}
                      data-slot="resource-row"
                      className={resourceRowClassName}
                    >
                      {content}
                    </a>
                  ) : (
                    <ResourceButton
                      key={reference.id}
                      type="button"
                      data-slot="resource-row"
                      className={resourceRowClassName}
                      title={reference.name}
                      onClick={() => onPreview(reference)}
                    >
                      {content}
                    </ResourceButton>
                  )
                }
                return (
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
              })}
            </section>
          )}
          {sources.length > 0 && outputs.length > 0 && <Separator />}
          {outputs.length > 0 && (
            <section
              className="flex min-w-0 flex-col gap-1.5"
              aria-label="产出"
            >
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
          {workspaceId && services.length > 0 && (
            <>
              {hasResources && <Separator />}
              <section
                className="flex min-w-0 flex-col gap-1.5"
                aria-label="服务"
              >
                <h2 className="text-xs font-medium text-muted-foreground">
                  服务
                </h2>
                {services.map((service) => {
                  const status = SERVICE_STATUS_META[service.status]
                  return (
                    <div
                      key={service.jobId}
                      className="flex min-w-0 items-center gap-1"
                    >
                      <ResourceButton
                        type="button"
                        data-slot="resource-row"
                        className={`${resourceRowClassName} flex-1`}
                        title={service.serviceName}
                        onClick={() => onOpenService(service)}
                      >
                        <span
                          className={resourceIconClassName}
                          aria-hidden="true"
                        >
                          <TerminalIcon className="size-4.5" />
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {service.serviceName}
                        </span>
                        <Badge variant={status.variant}>{status.label}</Badge>
                      </ResourceButton>
                      <ServiceActions
                        workspaceId={workspaceId}
                        service={service}
                        size="icon-xs"
                        onChange={onRefreshServices}
                        onKilled={onKillService}
                      />
                    </div>
                  )
                })}
                {servicesError && (
                  <div role="alert" className="flex flex-col items-start gap-1">
                    <p className="text-xs text-destructive">{servicesError}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={onRefreshServices}
                    >
                      重试
                    </Button>
                  </div>
                )}
              </section>
            </>
          )}
          {empty && (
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
