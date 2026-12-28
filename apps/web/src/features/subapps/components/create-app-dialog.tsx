import { useState, type FormEvent } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldSet,
  FieldLegend,
  FieldContent,
  FieldTitle,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

import { subAppsApi } from "../api/subapps-api"
import {
  PROJECT_SOURCE,
  type ProjectSource,
  type SubAppDetail,
} from "../model/types"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { WorkspacePicker } from "./workspace-picker"

const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/

const options = {
  [PROJECT_SOURCE.CONTAINER]: ["容器应用", "连接 Git、Docker 镜像或本地源码"],
  [PROJECT_SOURCE.STATIC]: ["静态网站模板", "编辑页面后直接打包"],
  [PROJECT_SOURCE.NODE]: ["Node.js 构建模板", "在沙箱中构建静态网站"],
  [PROJECT_SOURCE.WORKSPACE]: ["已有工作区", "使用现有目录与源码"],
  [PROJECT_SOURCE.UPLOAD]: ["上传部署包", "使用 ZIP 或 tar.gz 制品"],
}

/** 并排选择来源和填写应用信息，切换来源保留已填内容。 */
export function CreateAppDialog({
  open,
  onOpenChange,
  domain,
  builderApps,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  domain: string
  builderApps: string[]
  onCreated: (app: SubAppDetail, container: boolean) => void
}) {
  const [source, setSource] = useState<ProjectSource>(PROJECT_SOURCE.STATIC)
  const [workspaceId, setWorkspaceId] = useState("")
  const [error, setError] = useState("")
  const [slug, setSlug] = useState("")
  const [name, setName] = useState("")
  const [summary, setSummary] = useState("")
  const [pending, setPending] = useState(false)
  const slugInvalid =
    slug !== "" && (!SLUG_PATTERN.test(slug) || slug.includes("--"))

  /** Allocate a fresh template or link existing files without overwriting them. */
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError("")
    setPending(true)
    try {
      const app = await subAppsApi.create({
        slug,
        template:
          source === PROJECT_SOURCE.STATIC || source === PROJECT_SOURCE.NODE
            ? source
            : undefined,
        workspaceId:
          source === PROJECT_SOURCE.WORKSPACE ? workspaceId : undefined,
        name: name.trim(),
        summary: summary.trim(),
      })
      toast.success(`已创建「${app.name}」`)
      setSlug("")
      setName("")
      setSummary("")
      setSource(PROJECT_SOURCE.STATIC)
      setWorkspaceId("")
      onCreated(app, source === PROJECT_SOURCE.CONTAINER)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "创建失败")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(open) => {
        if (!pending) {
          setError("")
          onOpenChange(open)
        }
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl"
        showCloseButton={!pending}
      >
        <form onSubmit={submit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>新建应用</DialogTitle>
            <DialogDescription>
              创建后可以继续配置，确认发布前不会上线。
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-w-0 items-start gap-6 sm:grid-cols-2">
            <FieldGroup>
              <FieldSet>
                <FieldLegend variant="label">应用来源</FieldLegend>
                <RadioGroup
                  aria-label="应用来源"
                  className="grid-cols-1"
                  value={source}
                  onValueChange={(value) => {
                    setSource(value as ProjectSource)
                    setError("")
                  }}
                  disabled={pending}
                >
                  {Object.entries(options)
                    .filter(
                      ([key]) =>
                        key !== PROJECT_SOURCE.CONTAINER ||
                        builderApps.length > 0
                    )
                    .map(([value, [title, description]]) => (
                      <FieldLabel key={value} htmlFor={"source-" + value}>
                        <Field orientation="horizontal">
                          <RadioGroupItem
                            value={value}
                            id={"source-" + value}
                          />
                          <FieldContent>
                            <FieldTitle>{title}</FieldTitle>
                            <FieldDescription>{description}</FieldDescription>
                          </FieldContent>
                        </Field>
                      </FieldLabel>
                    ))}
                </RadioGroup>
              </FieldSet>
              {source === PROJECT_SOURCE.CONTAINER && (
                <FieldDescription>
                  节点允许构建的应用标识为 {builderApps.join("、")}
                  。创建后在服务概览设置来源。
                </FieldDescription>
              )}
              {source === PROJECT_SOURCE.WORKSPACE && (
                <WorkspacePicker
                  value={workspaceId}
                  onChange={setWorkspaceId}
                />
              )}
            </FieldGroup>
            <FieldGroup>
              <div className="grid items-start gap-4">
                <Field>
                  <FieldLabel htmlFor="sub-app-name">应用名称</FieldLabel>
                  <Input
                    id="sub-app-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="客户管理"
                    disabled={pending}
                    maxLength={60}
                    required
                  />
                </Field>
                <Field data-invalid={slugInvalid || undefined}>
                  <FieldLabel htmlFor="sub-app-slug">
                    子域名（创建后不可修改）
                  </FieldLabel>
                  <Input
                    id="sub-app-slug"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase())}
                    placeholder="crm"
                    disabled={pending}
                    maxLength={32}
                    aria-describedby="app-address"
                    autoComplete="off"
                    aria-invalid={slugInvalid || undefined}
                    required
                  />
                  <FieldDescription id="app-address" className="wrap-anywhere">
                    {slugInvalid
                      ? "3–32 位，小写字母开头，连字符不能连续或结尾"
                      : domain
                        ? `${slug || "crm"}.${domain}`
                        : "小写字母开头，长度 3–32 位"}
                  </FieldDescription>
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="sub-app-summary">简介（选填）</FieldLabel>
                <Textarea
                  id="sub-app-summary"
                  placeholder="说明应用的用途"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  maxLength={200}
                  disabled={pending}
                  rows={2}
                />
              </Field>
            </FieldGroup>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              disabled={
                (source === PROJECT_SOURCE.CONTAINER &&
                  !builderApps.includes(slug)) ||
                (source === PROJECT_SOURCE.WORKSPACE && !workspaceId) ||
                pending ||
                slugInvalid ||
                !slug ||
                !name.trim()
              }
            >
              {pending
                ? "创建中…"
                : source === PROJECT_SOURCE.CONTAINER
                  ? "创建并设置来源"
                  : source === PROJECT_SOURCE.UPLOAD
                    ? "创建并选择部署包"
                    : "创建并开发"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
