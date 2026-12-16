import { useRef, useState, type ChangeEvent, type DragEvent } from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import {
  FileArchiveIcon,
  GitBranchIcon,
  UploadIcon,
} from "lucide-react"

import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

import { subAppsApi } from "../api/subapps-api"
import { formatRepoSlug, useCicdConfig } from "../model/cicd-store"
import { formatBytes } from "../model/format"

export const DEPLOY_SOURCE_TAB = {
  GITHUB: "github",
  UPLOAD: "upload",
} as const
export type DeploySourceTab =
  (typeof DEPLOY_SOURCE_TAB)[keyof typeof DEPLOY_SOURCE_TAB]

type DeploySourceDialogProps = {
  appId: string
  open: boolean
  initialTab?: DeploySourceTab
  onOpenChange: (open: boolean) => void
}

/** 新建部署弹窗：支持关联 GitHub 仓库部署或拖拽上传部署包。 */
export function DeploySourceDialog({
  appId,
  open,
  initialTab = DEPLOY_SOURCE_TAB.UPLOAD,
  onOpenChange,
}: DeploySourceDialogProps) {
  const navigate = useNavigate()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { config, saveConfig } = useCicdConfig(appId)

  const [tab, setTab] = useState<DeploySourceTab>(initialTab)
  const [dragging, setDragging] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  const [repoUrl, setRepoUrl] = useState(config.repoUrl)
  const [branch, setBranch] = useState(config.branch || "main")
  const [buildCommand, setBuildCommand] = useState(config.buildCommand)
  const [autoDeploy, setAutoDeploy] = useState(config.autoDeploy)

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setTab(initialTab)
      setRepoUrl(config.repoUrl)
      setBranch(config.branch || "main")
      setBuildCommand(config.buildCommand)
      setAutoDeploy(config.autoDeploy)
      setSelectedFile(null)
    }
    onOpenChange(nextOpen)
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file) setSelectedFile(file)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files?.[0]
    if (file) setSelectedFile(file)
  }

  const submitUpload = async () => {
    if (!selectedFile) {
      fileInputRef.current?.click()
      return
    }
    setUploading(true)
    try {
      const release = await subAppsApi.upload(appId, selectedFile)
      toast.success(`已上传 r${release.number}`)
      onOpenChange(false)
      navigate(`/apps/${appId}/deploy/${release.id}`)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "上传失败")
    } finally {
      setUploading(false)
    }
  }

  const submitGithub = () => {
    const trimmedUrl = repoUrl.trim()
    if (!trimmedUrl) {
      toast.error("请输入 GitHub 仓库链接")
      return
    }
    const nextBranch = branch.trim() || "main"
    saveConfig({
      ...config,
      repoUrl: trimmedUrl,
      branch: nextBranch,
      buildCommand: buildCommand.trim(),
      autoDeploy,
    })
    toast.success(
      `已关联 ${formatRepoSlug(trimmedUrl)} (${nextBranch})，CI/CD 配置已保存`
    )
    onOpenChange(false)
    navigate(`/apps/${appId}/cicd`)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新建部署</DialogTitle>
          <DialogDescription>
            上传部署包立即进入发布向导，或关联 GitHub 仓库走 CI/CD 自动部署。
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as DeploySourceTab)}
        >
          <TabsList className="w-full">
            <TabsTrigger value={DEPLOY_SOURCE_TAB.GITHUB}>
              <GitBranchIcon aria-hidden="true" />
              GitHub 仓库
            </TabsTrigger>
            <TabsTrigger value={DEPLOY_SOURCE_TAB.UPLOAD}>
              <UploadIcon aria-hidden="true" />
              上传部署包
            </TabsTrigger>
          </TabsList>

          <TabsContent
            value={DEPLOY_SOURCE_TAB.GITHUB}
            className="mt-4 flex flex-col gap-4"
          >
            <Field>
              <FieldLabel htmlFor="deploy-github-url">
                GitHub 仓库链接
              </FieldLabel>
              <Input
                id="deploy-github-url"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
              />
              <FieldDescription>
                支持公开仓库或已配置访问令牌的私有仓库地址。
              </FieldDescription>
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="deploy-github-branch">
                  分支 / Tag
                </FieldLabel>
                <Input
                  id="deploy-github-branch"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="deploy-github-build">
                  构建命令（可选）
                </FieldLabel>
                <Input
                  id="deploy-github-build"
                  value={buildCommand}
                  onChange={(e) => setBuildCommand(e.target.value)}
                  placeholder="deno task build"
                />
              </Field>
            </div>

            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={autoDeploy}
                onCheckedChange={(checked) => setAutoDeploy(Boolean(checked))}
              />
              <span>Push 到该分支时自动触发构建与上线 (CI/CD)</span>
            </label>
          </TabsContent>

          <TabsContent
            value={DEPLOY_SOURCE_TAB.UPLOAD}
            className="mt-4 flex flex-col gap-4"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.tar.gz,.tgz,application/zip,application/gzip"
              className="hidden"
              onChange={handleFileChange}
              aria-label="选择 release 部署包"
            />
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  fileInputRef.current?.click()
                }
              }}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors ${
                dragging
                  ? "border-primary bg-accent/50"
                  : "border-border bg-muted/30 hover:bg-accent/30"
              }`}
            >
              <FileArchiveIcon
                className="size-6 text-muted-foreground"
                aria-hidden="true"
              />
              {selectedFile ? (
                <div className="flex flex-col items-center gap-1">
                  <span className="text-sm font-medium">
                    {selectedFile.name}
                  </span>
                  <Badge variant="info-light">
                    {formatBytes(selectedFile.size)}
                  </Badge>
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium">
                    点击选择或拖拽部署包到这里
                  </span>
                  <span className="text-xs text-muted-foreground">
                    支持包含 manifest.json 的 .zip、.tar.gz、.tgz
                  </span>
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          {tab === DEPLOY_SOURCE_TAB.GITHUB ? (
            <Button type="button" size="sm" onClick={submitGithub}>
              保存并配置流水线
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={uploading}
              onClick={() => void submitUpload()}
            >
              {uploading
                ? "上传中…"
                : selectedFile
                  ? "上传并进入部署向导"
                  : "选择文件"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
