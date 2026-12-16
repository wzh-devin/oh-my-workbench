import { useState } from "react"
import { ListIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"

import { subAppsApi } from "../api/subapps-api"
import { EVENT_KIND_LABEL } from "../model/format"
import { EVENT_KIND, type EventKind } from "../model/types"
import { useResource } from "../model/use-resource"
import { useAppContext } from "./app-detail-layout"
import { EventRow } from "./app-overview"
import { RegionError } from "./region-error"

const FILTERS: { value: EventKind | ""; label: string }[] = [
  { value: "", label: "全部" },
  ...Object.values(EVENT_KIND).map((kind) => ({
    value: kind,
    label: EVENT_KIND_LABEL[kind],
  })),
]

/** 事件：部署、release、配置、健康检查与启停记录，可按类别筛选。 */
export function AppEvents() {
  const { app } = useAppContext()
  const [kind, setKind] = useState<EventKind | "">("")
  const { data, error, loading, reload } = useResource(
    (signal) => subAppsApi.events(app.id, kind, signal),
    [app.id, kind, app.liveDeploymentId]
  )

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>事件</CardTitle>
        <div
          role="group"
          aria-label="事件类别"
          className="flex flex-wrap items-center gap-1"
        >
          {FILTERS.map((item) => (
            <Button
              key={item.value}
              type="button"
              size="sm"
              variant={kind === item.value ? "secondary" : "ghost"}
              aria-pressed={kind === item.value}
              onClick={() => setKind(item.value)}
            >
              {item.label}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        {error ? (
          <RegionError message={error} onRetry={() => void reload()} />
        ) : loading && !data ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-2/3" />
          </div>
        ) : data?.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ListIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>没有事件</EmptyTitle>
              <EmptyDescription>这个类别下还没有记录。</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                variant="outline"
                onClick={() => setKind("")}
              >
                查看全部
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <ul className="flex flex-col divide-y">
            {data?.map((event) => (
              <EventRow key={event.id} event={event} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
