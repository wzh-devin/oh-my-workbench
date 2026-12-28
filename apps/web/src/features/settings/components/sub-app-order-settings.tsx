import { arrayMove } from "@dnd-kit/sortable"
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { Link } from "react-router"

import { Button, buttonVariants } from "@/components/ui/button"
import { Empty, EmptyDescription } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { AppIcon } from "@/features/subapps/components/app-icon"
import { RegionError } from "@/features/subapps/components/region-error"
import {
  saveSidebarAppOrder,
  useSidebarApps,
} from "@/features/subapps/model/market"
import { MARKET_PATH } from "@/features/subapps/model/types"

import { SettingsSection } from "./sections/settings-section"

/** 在通用设置中调整侧栏子应用顺序，保存成功后侧栏同步更新。 */
export function SubAppOrderSettings() {
  const { apps, loading, error, reload, hasCustomOrder } = useSidebarApps()
  const ids = apps.map((app) => app.id)

  return (
    <SettingsSection
      title="侧栏子应用排序"
      action={
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!hasCustomOrder}
          onClick={() => saveSidebarAppOrder([])}
        >
          恢复默认
        </Button>
      }
    >
      {loading ? (
        <Skeleton
          role="status"
          aria-label="正在加载侧栏子应用"
          className="h-24 w-full"
        />
      ) : error ? (
        <RegionError message={error} onRetry={reload} />
      ) : apps.length === 0 ? (
        <Empty>
          <EmptyDescription>暂无可排序的子应用</EmptyDescription>
          <Link
            to={MARKET_PATH}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            前往应用市场
          </Link>
        </Empty>
      ) : (
        <ol className="divide-y divide-border/60">
          {apps.map((app, index) => (
            <li key={app.id} className="flex items-center gap-2 px-4 py-2">
              <AppIcon
                app={app}
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span
                className="min-w-0 flex-1 truncate text-sm"
                title={app.name}
              >
                {app.name}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`置顶${app.name}`}
                  disabled={index === 0}
                  onClick={() => saveSidebarAppOrder(arrayMove(ids, index, 0))}
                >
                  置顶
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`上移${app.name}`}
                  title="上移"
                  disabled={index === 0}
                  onClick={() =>
                    saveSidebarAppOrder(arrayMove(ids, index, index - 1))
                  }
                >
                  <ChevronUpIcon aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`下移${app.name}`}
                  title="下移"
                  disabled={index === apps.length - 1}
                  onClick={() =>
                    saveSidebarAppOrder(arrayMove(ids, index, index + 1))
                  }
                >
                  <ChevronDownIcon aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </SettingsSection>
  )
}
