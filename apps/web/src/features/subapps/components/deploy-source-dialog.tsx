import { useRef, useState } from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import { FileArchiveIcon } from "lucide-react"

import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

import { subAppsApi } from "../api/subapps-api"
import { releaseVersionPattern } from "../model/types"
import { ReleaseVersionField } from "./release-version-field"
import { formatBytes } from "../model/format"

type DeploySourceDialogProps = {
  appId: string
  nextVersion: string
  onUploaded: () => Promise<void>
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** 上传不可变制品并进入配置向导。 */
export function DeploySourceDialog({
  appId,
  nextVersion,
  onUploaded,
  open,
  onOpenChange,
}: DeploySourceDialogProps) {
  const navigate = useNavigate()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [version, setVersion] = useState(nextVersion)
  const [dragging, setDragging] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [error, setError] = useState("")
  const [uploading, setUploading] = useState(false)

  /** 文件选择与拖放共用格式和大小检查，服务端负责校验包内容。 */
  function selectFile(files: FileList) {
    if (!files.length || uploading) return
    const file = files[0]
    const reason =
      files.length !== 1
        ? "一次只能选择一个部署包"
        : !/\.(zip|tar\.gz|tgz)$/i.test(file.name)
          ? "请选择 ZIP、tar.gz 或 tgz 文件"
          : !file.size || file.size > 64 * 1024 * 1024
            ? "文件不能为空，也不能超过 64 MiB"
            : ""
    setError(reason)
    setSelectedFile(reason ? null : file)
  }

  /** 上传成功后打开已登记的版本。 */
  const submitUpload = async () => {
    if (!selectedFile) {
      fileInputRef.current?.click()
      return
    }
    setError("")
    setUploading(true)
    try {
      const release = await subAppsApi.upload(appId, selectedFile, version)
      toast.success(
        release.version === version
          ? `已上传 ${release.version}`
          : `内容相同，已复用 ${release.version}`
      )
      void onUploaded()
      onOpenChange(false)
      navigate(`/apps/${appId}/configure/${release.id}`)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "上传失败")
    } finally {
      setUploading(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!uploading) onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!uploading}>
        <DialogHeader>
          <DialogTitle>上传部署包</DialogTitle>
          <DialogDescription>
            根目录需包含 manifest.json，环境变量在下一步填写。
          </DialogDescription>
        </DialogHeader>
        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,.tar.gz,.tgz,application/zip,application/gzip"
          className="hidden"
          onChange={(event) => {
            if (event.target.files) selectFile(event.target.files)
            event.target.value = ""
          }}
          aria-label="选择部署包"
        />
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            selectFile(event.dataTransfer.files)
          }}
          className={`flex flex-col items-center justify-center gap-2 border border-dashed px-4 py-8 text-center transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
            dragging
              ? "border-primary"
              : "border-border hover:border-foreground/40"
          }`}
        >
          <FileArchiveIcon
            className="size-6 text-muted-foreground"
            aria-hidden="true"
          />
          {selectedFile ? (
            <div className="flex flex-col items-center gap-1">
              <span className="text-sm font-medium wrap-anywhere">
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
                ZIP、tar.gz、tgz · 最大 64 MiB
              </span>
            </div>
          )}
        </button>
        <ReleaseVersionField
          value={version}
          onChange={setVersion}
          disabled={uploading}
        />
        {error && (
          <span role="alert" className="text-sm text-destructive">
            {error}
          </span>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={uploading || !releaseVersionPattern.test(version)}
            onClick={() => void submitUpload()}
          >
            {uploading ? "上传中…" : selectedFile ? "上传并配置" : "选择文件"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
