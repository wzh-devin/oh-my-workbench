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
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

import { subAppsApi } from "../api/subapps-api"
import type { SubAppDetail } from "../model/types"

const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/

/** 新建应用：子域名、名称和简介；子域名创建后不可修改。 */
export function CreateAppDialog({
  open,
  onOpenChange,
  domain,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  domain: string
  onCreated: (app: SubAppDetail) => void
}) {
  const [slug, setSlug] = useState("")
  const [name, setName] = useState("")
  const [summary, setSummary] = useState("")
  const [pending, setPending] = useState(false)
  const slugInvalid =
    slug !== "" && (!SLUG_PATTERN.test(slug) || slug.includes("--"))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setPending(true)
    try {
      const app = await subAppsApi.create({
        slug,
        name: name.trim(),
        summary: summary.trim(),
      })
      toast.success(`已创建「${app.name}」`)
      setSlug("")
      setName("")
      setSummary("")
      onCreated(app)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "创建失败")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>新建应用</DialogTitle>
            <DialogDescription>创建后上传 release 并部署。</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={slugInvalid || undefined}>
              <FieldLabel htmlFor="sub-app-slug">子域名</FieldLabel>
              <Input
                id="sub-app-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
                placeholder="crm"
                autoComplete="off"
                aria-invalid={slugInvalid || undefined}
                required
              />
              <FieldDescription>
                {slugInvalid
                  ? "3–32 位小写字母、数字或连字符，以字母开头"
                  : domain
                    ? `访问地址 ${slug || "名称"}.${domain}，创建后不可修改`
                    : "创建后不可修改"}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="sub-app-name">名称</FieldLabel>
              <Input
                id="sub-app-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="客户管理"
                maxLength={60}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="sub-app-summary">简介</FieldLabel>
              <Textarea
                id="sub-app-summary"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                maxLength={200}
                rows={2}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              disabled={pending || slugInvalid || !slug || !name.trim()}
            >
              创建
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
