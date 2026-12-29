import { useRef } from "react"
import {
  CopyIcon,
  DownloadIcon,
  FolderInputIcon,
  InfoIcon,
  LockIcon,
  LockOpenIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RotateCcwIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Asset } from "@/features/workbench/model/model"
import { isEntryLocked, type AssetEntry } from "../model/asset-rules"
import type { AssetAction } from "./asset-dialogs"

/** 文件菜单沿用资产操作；缩略图重试只在真实失败时出现。 */
export function AssetActions({
  entry,
  menuOnly,
  context = false,
  trash,
  onAction,
  onRename,
  onDownload,
  onStar,
  onTrash,
  onRestore,
  onDelete,
  onLocate,
  onDetails,
  onThumbnailRetry,
  onLock,
}: {
  entry: AssetEntry
  menuOnly: boolean
  context?: boolean
  trash: boolean
  onRename: (entry: AssetEntry) => void
  onAction: (action: AssetAction) => void
  onDownload: (asset: Asset) => void
  onStar: (entry: AssetEntry) => void
  onTrash: (ids: string[]) => void
  onRestore: (ids: string[]) => void
  onDelete: (ids: string[]) => void
  onLocate: (entry: AssetEntry) => void
  onDetails: (entry: AssetEntry) => void
  onThumbnailRetry: (entry: AssetEntry) => void
  onLock: (entry: AssetEntry, locked: boolean) => void
}) {
  const renameAfterClose = useRef(false)
  const skipRestoreFocus = useRef(false)
  const menu = (
    <DropdownMenuContent
      className="w-44"
      align={context ? "start" : "end"}
      finalFocus={() => !skipRestoreFocus.current}
    >
      {trash ? (
        <>
          <DropdownMenuItem onClick={() => onRestore([entry.id])}>
            <RotateCcwIcon aria-hidden="true" />
            恢复
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onDelete([entry.id])}
          >
            <Trash2Icon aria-hidden="true" />
            彻底删除
          </DropdownMenuItem>
        </>
      ) : (
        <>
          {menuOnly && entry.kind === "file" && (
            <DropdownMenuItem onClick={() => onDownload(entry)}>
              <DownloadIcon aria-hidden="true" />
              下载
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => {
              if (context) onRename(entry)
              else renameAfterClose.current = true
              skipRestoreFocus.current = true
            }}
          >
            <PencilIcon aria-hidden="true" />
            重命名
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onAction({ mode: "move", ids: [entry.id] })}
          >
            <FolderInputIcon aria-hidden="true" />
            移动到
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onAction({ mode: "copy", ids: [entry.id] })}
          >
            <CopyIcon aria-hidden="true" />
            复制到
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onStar(entry)}>
            <StarIcon aria-hidden="true" />
            {entry.starred ? "取消收藏" : "收藏"}
          </DropdownMenuItem>
          {entry.locked ? (
            <DropdownMenuItem onClick={() => onLock(entry, false)}>
              <LockOpenIcon aria-hidden="true" />
              解除锁定
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              disabled={entry.inheritedLocked}
              onClick={() => onLock(entry, true)}
            >
              <LockIcon aria-hidden="true" />
              {entry.inheritedLocked ? "上级已加锁" : "加锁"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => onLocate(entry)}>
            <FolderInputIcon aria-hidden="true" />
            打开所在位置
          </DropdownMenuItem>
          {entry.thumbnail?.status === "failed" && !isEntryLocked(entry) && (
            <DropdownMenuItem onClick={() => onThumbnailRetry(entry)}>
              <RotateCcwIcon aria-hidden="true" />
              重新生成缩略图
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onTrash([entry.id])}
          >
            <Trash2Icon aria-hidden="true" />
            移入回收站
          </DropdownMenuItem>
        </>
      )}
      <DropdownMenuItem onClick={() => onDetails(entry)}>
        <InfoIcon aria-hidden="true" />
        详情
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
  if (context) return menu
  return (
    <div className="flex items-center justify-end gap-1">
      {!menuOnly && !trash && (entry.locked || !entry.inheritedLocked) && (
        <Button
          type="button"
          size="icon-sm"
          variant={entry.locked ? "secondary" : "ghost"}
          className={
            entry.locked
              ? undefined
              : "[@media(hover:hover)]:opacity-0 group-hover/entry:opacity-100 group-focus-within/entry:opacity-100 motion-reduce:transition-none"
          }
          aria-label={
            entry.locked ? `解除锁定：${entry.name}` : `加锁：${entry.name}`
          }
          title={entry.locked ? "点击解除锁定" : "加锁"}
          onClick={() => onLock(entry, !entry.locked)}
        >
          {entry.locked ? (
            <LockIcon aria-hidden="true" />
          ) : (
            <LockOpenIcon aria-hidden="true" />
          )}
        </Button>
      )}
      {!menuOnly && !trash && entry.kind === "file" && (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="[@media(hover:hover)]:opacity-0 group-hover/entry:opacity-100 group-focus-within/entry:opacity-100 motion-reduce:transition-none"
          title="下载"
          aria-label={`下载：${entry.name}`}
          onClick={() => onDownload(entry)}
        >
          <DownloadIcon aria-hidden="true" />
        </Button>
      )}
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) skipRestoreFocus.current = false
        }}
        onOpenChangeComplete={(open) => {
          if (!open && renameAfterClose.current) {
            renameAfterClose.current = false
            onRename(entry)
          }
        }}
      >
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`文件操作：${entry.name}`}
              data-asset-action-id={entry.id}
            />
          }
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </DropdownMenuTrigger>
        {menu}
      </DropdownMenu>
    </div>
  )
}
