import type { ReactNode } from "react"
import { ContextMenu } from "@base-ui/react/context-menu"
import {
  ChevronDownIcon,
  LockIcon,
  LockOpenIcon,
  MoreHorizontalIcon,
  Settings2Icon,
  StarIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import type {
  StorageConnection,
  AssetFolder,
} from "@/features/workbench/model/model"

export type Location = StorageConnection | AssetFolder
export type LocationRenderer = (
  location: Location,
  row?: ReactNode
) => ReactNode

/** 侧栏行和当前路径共用目标及操作，右键不改变当前浏览位置。 */
export function LocationMenu({
  location,
  children,
  disabled,
  onManage,
  onLock,
  onStar,
}: {
  location: Location
  children?: ReactNode
  disabled: boolean
  onManage: (storage: StorageConnection) => void
  onLock: () => void
  onStar: (folder: AssetFolder) => void
}) {
  const folder = "connectionId" in location
  const inherited = folder && location.inheritedLocked && !location.locked
  const name = folder ? "目录" : "存储"
  const items = (
    <>
      {folder ? (
        <DropdownMenuItem disabled={disabled} onClick={() => onStar(location)}>
          <StarIcon aria-hidden="true" />
          {location.starred ? "取消收藏" : "收藏目录"}
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem
          disabled={disabled}
          onClick={() => onManage(location)}
        >
          <Settings2Icon aria-hidden="true" />
          管理连接
        </DropdownMenuItem>
      )}
      <DropdownMenuItem disabled={disabled || inherited} onClick={onLock}>
        {location.locked ? (
          <LockOpenIcon aria-hidden="true" />
        ) : (
          <LockIcon aria-hidden="true" />
        )}
        {inherited
          ? "上级已加锁"
          : location.locked
            ? `解除${name}锁`
            : `加锁${name}`}
      </DropdownMenuItem>
    </>
  )
  const label = `${name}操作：${location.name}`
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={children ? <div role="presentation" /> : <span />}
        className={
          children
            ? "group/location relative flex min-w-0 items-center"
            : "inline-flex max-w-full align-middle"
        }
      >
        {children}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                size={children ? "icon-sm" : "sm"}
                variant="ghost"
                aria-label={label}
                title={children ? label : location.name}
                className={
                  children
                    ? "absolute right-0 z-30 text-muted-foreground aria-expanded:opacity-100 group-focus-within/location:opacity-100 group-hover/location:opacity-100 group-has-[[data-selected=true]]/location:opacity-100 [@media(hover:hover)]:opacity-0"
                    : "min-w-0 max-w-full text-sm"
                }
              />
            }
          >
            {children ? (
              <MoreHorizontalIcon aria-hidden="true" />
            ) : (
              <>
                {(location.locked || inherited) && (
                  <LockIcon aria-hidden="true" />
                )}
                <span className="truncate">{location.name}</span>
                <ChevronDownIcon
                  aria-hidden="true"
                  className="text-muted-foreground"
                />
              </>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent
            aria-label={label}
            align={children ? "end" : "start"}
            className="w-40"
          >
            {items}
          </DropdownMenuContent>
        </DropdownMenu>
      </ContextMenu.Trigger>
      <DropdownMenuContent aria-label={label} className="w-40">
        {items}
      </DropdownMenuContent>
    </ContextMenu.Root>
  )
}
