import { useState } from "react"
import { ChevronRight, Bot, UserRound, ScanSearch, Layers } from "lucide-react"
import {
  PACKAGE_MANAGER,
  PACKAGE_SCOPE,
  PACKAGE_SOURCE,
  type PackageManager,
} from "@workbench/agent-tools/enums"
import { Badge } from "@/components/reui/badge"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Card, CardContent } from "@/components/ui/card"
import { Item } from "@/components/ui/item"
import { Button } from "@/components/ui/button"
import { PackageIcon, displayNames, managerInfo } from "./package-icon"
import { packageScopes, type InstalledPackage } from "./sandbox-api"

const groups = [PACKAGE_MANAGER.APT, PACKAGE_MANAGER.NPM, PACKAGE_MANAGER.PIP]
const sources = {
  [PACKAGE_SOURCE.IMAGE]: Layers,
  [PACKAGE_SOURCE.USER]: UserRound,
  [PACKAGE_SOURCE.AGENT]: Bot,
  [PACKAGE_SOURCE.EXTERNAL]: ScanSearch,
}

type ListProps = {
  items: InstalledPackage[]
  busy: boolean
  inspect: (item: InstalledPackage) => void
}

/** Keep long image inventories lazy while showing the matching workspace packages first. */
function PackageRows({
  items,
  busy,
  inspect,
  filtered,
}: ListProps & { filtered: boolean }) {
  const [limit, show] = useState(24)
  const [includeImage, toggleImage] = useState(false)
  const additions = items.filter((item) => item.scope !== PACKAGE_SCOPE.IMAGE)
  const bundled = items.length - additions.length
  const mixed = !filtered && additions.length > 0 && bundled > 0
  const visible = mixed && !includeImage ? additions : items
  return (
    <>
      <div className="grid min-w-0 gap-1 @2xl:grid-cols-2 @5xl:grid-cols-3">
        {visible.slice(0, limit).map((row) => {
          const Source = sources[row.source]
          return (
            <Item
              key={[row.name, row.scope, row.version].join("/")}
              size="xs"
              className="group min-w-0 cursor-pointer flex-nowrap text-left hover:bg-muted/60"
              render={
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`查看 ${row.name} ${row.version}`}
                  onClick={() => inspect(row)}
                />
              }
            >
              <PackageIcon name={row.name} manager={row.manager} />
              <span className="min-w-0 flex-1 truncate" title={row.name}>
                {row.name}
              </span>
              {row.active && <Badge variant="success-light">默认</Badge>}
              {row.scope !== PACKAGE_SCOPE.IMAGE && (
                <span title={packageScopes[row.scope]}>
                  <Source
                    aria-hidden
                    className="size-3.5 text-muted-foreground"
                  />
                </span>
              )}
              <span
                className="max-w-1/2 truncate font-mono text-xs text-muted-foreground"
                title={row.version}
              >
                {row.version}
              </span>
            </Item>
          )
        })}
      </div>
      {mixed && (
        <div className="flex justify-center">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={includeImage}
            onClick={() => toggleImage(!includeImage)}
          >
            <Layers aria-hidden />
            {includeImage ? "隐藏镜像内置" : "查看镜像内置"}（{bundled}）
          </Button>
        </div>
      )}
      {limit < visible.length && (
        <div className="flex justify-center">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => show(limit + 48)}
          >
            加载更多（剩余 {visible.length - limit}）
          </Button>
        </div>
      )}
    </>
  )
}

/** Keep frequently used runtimes in reach and collapse bundled libraries by ecosystem. */
export function PackageList({
  items,
  busy,
  inspect,
  filtered,
  initialGroup,
}: ListProps & { filtered: boolean; initialGroup?: PackageManager }) {
  const tools = items.filter((row) => row.manager === PACKAGE_MANAGER.MISE)
  const sections = groups
    .map((manager) => ({
      manager,
      ...managerInfo[manager],
      rows: items.filter((row) => row.manager === manager),
    }))
    .filter((g) => g.rows.length > 0)
  const expanded = sections
    .filter(
      (g) =>
        filtered ||
        g.manager === initialGroup ||
        g.rows.some((row) => row.scope !== PACKAGE_SCOPE.IMAGE)
    )
    .map((g) => g.manager)
  return (
    <>
      {tools.length > 0 && (
        <section className="grid min-w-0 gap-3">
          <h2 className="flex items-center gap-2 font-semibold tracking-tight">
            开发工具
            <span className="font-normal text-muted-foreground tabular-nums">
              {tools.length}
            </span>
          </h2>
          <div className="grid min-w-0 grid-cols-2 gap-3 @2xl:grid-cols-3 @4xl:grid-cols-4">
            {tools.map((row) => {
              const Source = sources[row.source]
              return (
                <Card
                  key={[row.name, row.scope, row.version].join("/")}
                  className="group relative min-w-0 has-focus-visible:ring-2 has-focus-visible:ring-ring"
                >
                  <CardContent>
                    <button
                      type="button"
                      className="flex w-full min-w-0 cursor-pointer flex-col gap-4 text-left outline-none after:absolute after:inset-0 after:transition-colors hover:after:bg-muted/30 motion-reduce:after:transition-none"
                      disabled={busy}
                      aria-label={`查看 ${row.name} ${row.version}`}
                      onClick={() => inspect(row)}
                    >
                      <span className="flex w-full min-w-0 items-center gap-3">
                        <PackageIcon
                          name={row.name}
                          manager={row.manager}
                          large
                        />
                        <span className="grid min-w-0 gap-0.5">
                          <span className="truncate font-semibold">
                            {Object.hasOwn(displayNames, row.name)
                              ? displayNames[row.name]
                              : row.name}
                          </span>
                          <span
                            className="truncate font-mono text-xs text-muted-foreground"
                            title={row.version}
                          >
                            {row.version}
                          </span>
                        </span>
                      </span>
                      <span className="flex w-full flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <Source aria-hidden className="size-3.5" />
                        {row.source === PACKAGE_SOURCE.AGENT
                          ? "Agent 安装"
                          : packageScopes[row.scope]}
                        {row.active && (
                          <Badge variant="success-light">默认</Badge>
                        )}
                        <ChevronRight
                          aria-hidden
                          className="ml-auto size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                        />
                      </span>
                    </button>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </section>
      )}
      {sections.length > 0 && (
        <section className="grid min-w-0 gap-3">
          <h2 className="flex items-center gap-2 font-semibold tracking-tight">
            软件与依赖
            <span className="font-normal text-muted-foreground tabular-nums">
              {items.length - tools.length}
            </span>
          </h2>
          <Card size="sm">
            <CardContent>
              <Accordion
                multiple
                key={String(filtered) + expanded.join("/")}
                defaultValue={expanded}
              >
                {sections.map(({ manager, icon, label, rows }) => (
                  <AccordionItem key={manager} value={manager}>
                    <AccordionTrigger className="min-w-0 items-center gap-3 hover:no-underline">
                      <PackageIcon name={icon} />
                      <span className="shrink-0">{label}</span>
                      <Badge variant="outline">{rows.length}</Badge>
                      <span className="hidden min-w-0 flex-1 truncate text-right text-xs font-normal text-muted-foreground @lg:block">
                        {rows
                          .slice(0, 4)
                          .map((row) => row.name)
                          .join("、")}
                        {rows.length > 4 ? " 等" : ""}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent>
                      <PackageRows
                        filtered={filtered}
                        items={rows}
                        busy={busy}
                        inspect={inspect}
                      />
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </CardContent>
          </Card>
        </section>
      )}
    </>
  )
}
