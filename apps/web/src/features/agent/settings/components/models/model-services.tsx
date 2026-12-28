import { useRef, useState } from "react"
import { PlusIcon, SearchIcon } from "lucide-react"
import { InnerPanel } from "@/components/app-shell/inner-panel"
import { useInnerSidebar } from "@/components/app-shell/inner-sidebar"
import { useSidebar } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { InnerNavButton } from "@/components/app-shell/inner-sidebar-nav"
import { Alert, AlertAction, AlertDescription } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { ProviderPanel } from "./provider-panel"
import { ProviderIcon } from "./provider-icon"
import {
  useModelServices,
  type ServiceEntry,
} from "../../hooks/use-model-services"

/** 按启用状态浏览服务商，窄屏用同一份目录切换连接。 */
function ProviderNav({
  services,
  current,
  busy,
  onSelect,
  onAdd,
}: {
  services: ServiceEntry[]
  current: string
  busy: boolean
  onSelect: (key: string) => void
  onAdd?: () => void
}) {
  const [query, setQuery] = useState("")
  const visible = services.filter((service) =>
    service.name.toLowerCase().includes(query.trim().toLowerCase())
  )
  const { isOpen } = useInnerSidebar()
  const add = (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      disabled={busy || !onAdd}
      title="添加自定义服务商"
      aria-label="添加自定义服务商"
      onClick={onAdd}
    >
      <PlusIcon aria-hidden="true" />
    </Button>
  )
  return (
    <>
      <div
        className={cn(
          "flex items-center gap-2 md:hidden",
          !isOpen && "lg:flex"
        )}
      >
        <Select
          value={current}
          disabled={busy}
          onValueChange={(value) => {
            if (value) onSelect(value)
          }}
          items={services.map((service) => ({
            value: service.key,
            label: service.name,
          }))}
        >
          <SelectTrigger className="w-full" aria-label="选择服务商">
            <SelectValue className="truncate" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {services.map((service) => (
                <SelectItem key={service.key} value={service.key}>
                  <ProviderIcon
                    presetId={service.presetId}
                    className="size-4"
                  />
                  <span className="truncate">{service.name}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {add}
      </div>
      <InnerPanel>
        <nav
          aria-label="服务商"
          className="flex min-h-0 flex-1 flex-col gap-4 p-2.5"
        >
          <div className="flex items-center gap-1">
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label="搜索服务商"
                placeholder="搜索服务商"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </InputGroup>
            {add}
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-0.5">
            {[true, false].map((active) => {
              const group = visible.filter(
                (service) => service.active === active
              )
              return (
                group.length > 0 && (
                  <div key={String(active)} className="flex flex-col gap-2">
                    <h2 className="px-2 text-xs text-muted-foreground">
                      {active ? "已启用" : "未启用"}
                    </h2>
                    {group.map((service) => (
                      <InnerNavButton
                        key={service.key}
                        type="button"
                        item={{
                          label: service.name,
                          icon: (
                            <ProviderIcon
                              presetId={service.presetId}
                              className="size-4"
                            />
                          ),
                        }}
                        isActive={service.key === current}
                        disabled={busy}
                        onClick={() => onSelect(service.key)}
                      >
                        {active && (
                          <span
                            aria-hidden="true"
                            className="ml-auto size-1.5 shrink-0 rounded-full bg-success"
                          />
                        )}
                      </InnerNavButton>
                    ))}
                  </div>
                )
              )
            })}
            {!visible.length && (
              <div
                role="status"
                className="flex flex-col items-center gap-2 text-xs text-muted-foreground"
              >
                没有匹配的服务商
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setQuery("")}
                >
                  清空搜索
                </Button>
              </div>
            )}
          </div>
        </nav>
      </InnerPanel>
    </>
  )
}

/** 二级栏选择服务商，右侧始终显示对应的连接和模型目录。 */
export function ModelServices() {
  const state = useModelServices()
  const {
    services,
    providerList,
    modelList,
    saveAction,
    selected,
    view,
    selectProvider,
  } = state
  const { setOpenMobile } = useSidebar()
  const top = useRef<HTMLElement>(null)
  const loading = providerList.loading || modelList.loading
  const error = providerList.error || modelList.error
  const busy = saveAction.pending
  /** 切换服务商时将新目录定位到顶部。 */
  function select(key: string) {
    setOpenMobile(false)
    if (key === selected.key) return
    selectProvider(key)
    top.current?.scrollIntoView({ block: "start" })
  }
  return (
    <section
      ref={top}
      data-agent-settings
      data-agent-model-settings
      aria-label="模型设置"
      className="mx-auto flex w-full min-w-0 scroll-mt-4 flex-col gap-4 pb-4 text-sm md:px-2 lg:px-6 lg:pt-3"
    >
      <h1 className="sr-only">模型设置</h1>
      <ProviderNav
        services={services}
        current={selected.key}
        busy={busy || loading || !!error}
        onAdd={selected.key === "custom" ? undefined : () => select("custom")}
        onSelect={select}
      />
      {loading ? (
        <div
          role="status"
          aria-label="正在读取模型服务"
          className="flex flex-col gap-4"
        >
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : error ? (
        <Alert variant="destructive" role="status">
          <AlertDescription>{error}</AlertDescription>
          <AlertAction>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                if (providerList.error) providerList.reload()
                if (modelList.error) modelList.reload()
              }}
            >
              重试
            </Button>
          </AlertAction>
        </Alert>
      ) : (
        <ProviderPanel key={view} service={selected} state={state} />
      )}
    </section>
  )
}
