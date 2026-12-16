import { useState } from "react"
import { toast } from "sonner"
import {
  CopyIcon,
  GitBranchIcon,
  RefreshCwIcon,
  SaveIcon,
  WebhookIcon,
} from "lucide-react"

import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"

import {
  formatRepoSlug,
  useCicdConfig,
  type CicdConfig,
} from "../model/cicd-store"
import { useAppContext } from "./app-detail-layout"

/** 生成可复制的 GitHub Actions 自动部署工作流模板。 */
function buildWorkflowYaml(branch: string) {
  return `name: Deploy to Workbench
on:
  push:
    branches: [${branch || "main"}]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Trigger Workbench Deploy
        run: |
          curl -fsSL -X POST "\${{ secrets.WORKBENCH_DEPLOY_HOOK }}" \\
            -H "X-Deploy-Signature: \${{ secrets.WORKBENCH_WEBHOOK_SECRET }}" \\
            -H "X-Deploy-Ref: \${{ github.sha }}"`
}

/** CI/CD 流水线配置页：GitHub 仓库关联、自动部署策略、构建命令与 Webhook。 */
export function AppCicd() {
  const { app } = useAppContext()
  const { config, saveConfig } = useCicdConfig(app.id)
  const [edits, setEdits] = useState<Partial<CicdConfig>>({})
  const draft: CicdConfig = { ...config, ...edits }

  const webhookUrl = `${window.location.origin}/api/sub-apps/${app.id}/hooks/deploy`
  const workflowYaml = buildWorkflowYaml(draft.branch)
  const connected = Boolean(draft.repoUrl.trim())

  const update = (patch: Partial<CicdConfig>) =>
    setEdits((prev) => ({ ...prev, ...patch }))

  const save = () => {
    saveConfig({
      ...draft,
      repoUrl: draft.repoUrl.trim(),
      branch: draft.branch.trim() || "main",
      rootDir: draft.rootDir.trim() || "./",
      healthCheckPath: draft.healthCheckPath.trim() || "/healthz",
    })
    setEdits({})
    toast.success("CI/CD 流水线配置已保存")
  }

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(label)
    } catch {
      toast.error("复制失败，请手动复制")
    }
  }

  const rotateSecret = () => {
    const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 16)
    const next = { ...draft, webhookSecret: `whsec_${suffix}` }
    saveConfig(next)
    setEdits({})
    toast.success("已重置 Webhook Secret")
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      <div className="flex flex-col gap-6 xl:col-span-7">
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <CardTitle>GitHub 仓库与自动部署</CardTitle>
                {connected ? (
                  <Badge variant="success-light">
                    <GitBranchIcon aria-hidden="true" />
                    {formatRepoSlug(draft.repoUrl)}
                  </Badge>
                ) : (
                  <Badge variant="secondary">未关联</Badge>
                )}
              </div>
              <CardDescription>
                关联仓库后，Push 到指定分支或合并 PR 即可自动触发构建与发布。
              </CardDescription>
            </div>
            <CardAction>
              <Button type="button" size="sm" onClick={save}>
                <SaveIcon aria-hidden="true" />
                保存配置
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="cicd-repo-url">GitHub 仓库地址</FieldLabel>
              <Input
                id="cicd-repo-url"
                value={draft.repoUrl}
                onChange={(e) => update({ repoUrl: e.target.value })}
                placeholder="https://github.com/owner/repo"
              />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="cicd-branch">生产分支</FieldLabel>
                <Input
                  id="cicd-branch"
                  value={draft.branch}
                  onChange={(e) => update({ branch: e.target.value })}
                  placeholder="main"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="cicd-root-dir">代码根目录</FieldLabel>
                <Input
                  id="cicd-root-dir"
                  value={draft.rootDir}
                  onChange={(e) => update({ rootDir: e.target.value })}
                  placeholder="./"
                />
              </Field>
            </div>

            <Separator />

            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium">
                    Push 到生产分支自动部署
                  </span>
                  <span className="text-xs text-muted-foreground">
                    收到 Webhook 后自动拉取代码、构建并在健康检查通过后切换流量。
                  </span>
                </div>
                <Switch
                  checked={draft.autoDeploy}
                  onCheckedChange={(checked) => update({ autoDeploy: checked })}
                  aria-label="Push 到生产分支自动部署"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium">
                    Pull Request 预览部署
                  </span>
                  <span className="text-xs text-muted-foreground">
                    为每个 PR 生成独立预览环境，合入或关闭后自动回收。
                  </span>
                </div>
                <Switch
                  checked={draft.prPreview}
                  onCheckedChange={(checked) => update({ prPreview: checked })}
                  aria-label="Pull Request 预览部署"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-0.5">
              <CardTitle>构建与运行命令</CardTitle>
              <CardDescription>
                覆盖仓库默认行为；留空时按 deno.json / manifest.json 自动推断。
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="cicd-build-cmd">构建命令</FieldLabel>
              <Input
                id="cicd-build-cmd"
                value={draft.buildCommand}
                onChange={(e) => update({ buildCommand: e.target.value })}
                placeholder="deno task build"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="cicd-start-cmd">启动命令</FieldLabel>
              <Input
                id="cicd-start-cmd"
                value={draft.startCommand}
                onChange={(e) => update({ startCommand: e.target.value })}
                placeholder="deno run --allow-net main.ts"
              />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="cicd-health-path">健康检查路径</FieldLabel>
              <Input
                id="cicd-health-path"
                value={draft.healthCheckPath}
                onChange={(e) => update({ healthCheckPath: e.target.value })}
                placeholder="/healthz"
              />
              <FieldDescription>
                新容器启动后请求该路径返回 2xx 才会切换线上流量。
              </FieldDescription>
            </Field>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-6 xl:col-span-5">
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <CardTitle>Deploy Webhook</CardTitle>
                <Badge variant="outline">
                  <WebhookIcon aria-hidden="true" />
                  POST
                </Badge>
              </div>
              <CardDescription>
                配置到 GitHub Repository Settings → Webhooks 或外部 CI。
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="cicd-webhook-url">Payload URL</FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  id="cicd-webhook-url"
                  readOnly
                  value={webhookUrl}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void copy(webhookUrl, "Webhook URL 已复制")}
                >
                  <CopyIcon aria-hidden="true" />
                  复制
                </Button>
              </div>
            </Field>

            <Field>
              <FieldLabel htmlFor="cicd-webhook-secret">
                Webhook Secret
              </FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  id="cicd-webhook-secret"
                  type="password"
                  readOnly
                  value={draft.webhookSecret}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void copy(draft.webhookSecret, "Webhook Secret 已复制")
                  }
                >
                  <CopyIcon aria-hidden="true" />
                  复制
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="outline"
                  aria-label="重置 Secret"
                  onClick={rotateSecret}
                >
                  <RefreshCwIcon aria-hidden="true" />
                </Button>
              </div>
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-0.5">
              <CardTitle>GitHub Actions 接入</CardTitle>
              <CardDescription>
                在 GitHub Runner 跑完测试与构建后，通过 Webhook 触发发布。
              </CardDescription>
            </div>
            <CardAction>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  void copy(workflowYaml, "GitHub Actions YAML 已复制")
                }
              >
                <CopyIcon aria-hidden="true" />
                复制 YAML
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <pre className="overflow-x-auto rounded-md bg-muted/50 p-3 font-mono text-xs leading-relaxed text-foreground">
              {workflowYaml}
            </pre>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
