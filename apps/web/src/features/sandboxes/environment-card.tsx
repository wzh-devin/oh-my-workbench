import type { ReactNode, Ref } from "react"
import {
  BracesIcon,
  CpuIcon,
  FolderCodeIcon,
  GlobeIcon,
  LayersIcon,
  MemoryStickIcon,
  PackageIcon,
  PlusIcon,
  ServerIcon,
  WifiOffIcon,
  ZapIcon,
} from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import type { ProfileDraft } from "./profile-dialog"
import type { Environment } from "./sandbox-api"

// Match the editable range of SandboxEnvironmentFields, not the host's total capacity.
const limits = { cpuMilli: 4000, memoryMiB: 4096 }
const presets = [
  {
    name: "轻量开发",
    icon: ZapIcon,
    environment: { cpuMilli: 500, memoryMiB: 512 },
  },
  {
    name: "应用构建",
    icon: PackageIcon,
    environment: { cpuMilli: 2000, memoryMiB: 2048 },
  },
  {
    name: "离线调试",
    icon: WifiOffIcon,
    environment: { cpuMilli: 1000, memoryMiB: 1024, offline: true },
  },
]

/** Display launch quotas and let a linked template receive focus without adding a tab stop. */
export function EnvironmentCard({
  name,
  environment,
  images,
  badge,
  version,
  workspace,
  targetRef,
  children,
}: {
  name: string
  environment: Environment
  images: string[]
  badge: ReactNode
  version?: number
  workspace?: boolean
  targetRef?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  const image = environment.image || images[0]
  const Icon = workspace ? FolderCodeIcon : version ? LayersIcon : ServerIcon
  const Network = environment.offline ? WifiOffIcon : GlobeIcon
  const cpu = environment.cpuMilli ?? 1000
  const memory = environment.memoryMiB ?? 1024
  return (
    <Card
      ref={targetRef}
      role={targetRef ? "group" : undefined}
      aria-label={targetRef ? name : undefined}
      tabIndex={targetRef ? -1 : undefined}
      className="@container focus:ring-2 focus:ring-primary/50 focus:outline-none"
    >
      <CardContent className="grid min-w-0 items-center gap-6 @2xl:grid-cols-[1fr_1.1fr]">
        <div className="flex min-w-0 items-center gap-3">
          <IconTile variant="frame" size="lg">
            <Icon aria-hidden />
          </IconTile>
          <div className="grid min-w-0 gap-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <CardTitle className="truncate" title={name}>
                {name}
              </CardTitle>
              {version && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  v{version}
                </span>
              )}
              {badge}
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <code
                title={image}
                className="truncate text-xs text-muted-foreground"
              >
                {image || "节点默认镜像"}
              </code>
              {environment.image &&
                images.length > 0 &&
                !images.includes(environment.image) && (
                  <Badge variant="destructive-light">镜像不可用</Badge>
                )}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {[
            {
              label: "CPU",
              value: cpu / 1000,
              max: limits.cpuMilli / 1000,
              unit: "核",
              icon: CpuIcon,
              color: "text-violet-500 dark:text-violet-400",
            },
            {
              label: "内存",
              value: memory,
              max: limits.memoryMiB,
              unit: "MiB",
              icon: MemoryStickIcon,
              color: "text-teal-500 dark:text-teal-400",
            },
          ].map(({ label, value, max, unit, icon: Metric, color }) => (
            <div
              key={label}
              className="flex flex-wrap items-center gap-2"
              title={`${label} 配额 ${value} / ${max} ${unit}`}
            >
              <svg
                viewBox="0 0 48 48"
                className={"size-10 shrink-0 @lg:size-14 " + color}
                aria-hidden
              >
                <circle
                  cx="24"
                  cy="24"
                  r="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  opacity=".14"
                />
                <circle
                  cx="24"
                  cy="24"
                  r="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeLinecap="round"
                  transform="rotate(-90 24 24)"
                  pathLength="1"
                  strokeDasharray={`${value / max} 1`}
                />
                <Metric x="15" y="15" width="18" height="18" aria-hidden />
              </svg>
              <div className="grid gap-0.5">
                <span className="text-xs text-muted-foreground">
                  {label} 配额
                </span>
                <span className="font-semibold tabular-nums">
                  {value} <span className="text-xs font-normal">{unit}</span>
                  <span className="sr-only">
                    ，上限 {max} {unit}
                  </span>
                </span>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
      <CardFooter className="mt-auto flex-wrap justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          {workspace && <span>下次启动配置</span>}
          <span className="inline-flex items-center gap-1.5">
            <Network aria-hidden className="size-4" />
            {environment.offline ? "离线" : "节点网络"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <BracesIcon aria-hidden className="size-4" />
            {Object.keys(environment.env ?? {}).length} 个变量
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      </CardFooter>
    </Card>
  )
}

/** Show editable presets by default, even when custom templates already exist. */
export function ProfileStarters({
  create,
}: {
  create: (draft: ProfileDraft) => void
}) {
  return (
    <Accordion defaultValue={["presets"]}>
      <AccordionItem value="presets">
        <AccordionTrigger>从预设创建</AccordionTrigger>
        <AccordionContent>
          <div className="grid gap-4 p-1 @2xl:grid-cols-3">
            {presets.map(({ name, icon: Icon, environment }) => (
              <Card key={name} className="relative">
                <CardContent className="grid gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Icon
                        aria-hidden
                        className="size-4 text-muted-foreground"
                      />
                      <CardTitle>{name}</CardTitle>
                    </div>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="outline"
                      aria-haspopup="dialog"
                      className="cursor-pointer after:absolute after:inset-0 after:z-10"
                      aria-label={`从${name}创建模板`}
                      onClick={() => create({ name, environment })}
                    >
                      <PlusIcon aria-hidden />
                    </Button>
                  </div>
                  <div className="grid gap-3 text-xs tabular-nums">
                    <div className="grid gap-1.5">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">CPU</span>
                        {environment.cpuMilli / 1000} 核
                      </div>
                      <Progress
                        aria-label="CPU 配额"
                        value={environment.cpuMilli}
                        max={limits.cpuMilli}
                        className="[&_[data-slot=progress-indicator]]:bg-violet-500 dark:[&_[data-slot=progress-indicator]]:bg-violet-400"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">内存</span>
                        {environment.memoryMiB} MiB
                      </div>
                      <Progress
                        aria-label="内存配额"
                        value={environment.memoryMiB}
                        max={limits.memoryMiB}
                        className="[&_[data-slot=progress-indicator]]:bg-teal-500 dark:[&_[data-slot=progress-indicator]]:bg-teal-400"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
