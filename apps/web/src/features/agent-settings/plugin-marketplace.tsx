import { useId, useRef, useState, type CSSProperties } from "react"
import { useSearchParams } from "react-router"
import {
  BlocksIcon,
  DatabaseIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import {
  SHEET_SHELL,
  SHEET_FOOTER,
} from "@/features/settings/components/sections/sheet-parts"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PLUGIN_CATALOG, PLUGIN_TYPES, type Plugin } from "./plugin-catalog"
import { useAgentSettings, useSettingsAction } from "./settings-state"

const transports = [
  { value: "http", label: "HTTP" },
  { value: "stdio", label: "本地命令" },
]
const customMcp: Plugin = {
  id: "custom",
  name: "添加自定义 MCP",
  type: "mcp",
  description: "",
  permissions: [],
  icon: DatabaseIcon,
}

/** 分类、安装确认和管理共用一份预览状态；授权与安装均不会作用于真实系统。 */
export function PluginMarketplace() {
  const settings = useAgentSettings()
  const action = useSettingsAction()
  const [params, setParams] = useSearchParams()
  const type =
    PLUGIN_TYPES.find((entry) => entry.id === params.get("type"))?.id ??
    PLUGIN_TYPES[0].id
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<Plugin>(customMcp)
  const [open, setOpen] = useState(false)
  const [transport, setTransport] = useState("http")
  const [error, setError] = useState("")
  const [removing, setRemoving] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const id = useId()
  const query = search.trim().toLocaleLowerCase()
  const catalog = [...PLUGIN_CATALOG, ...settings.customPlugins]
  const matching = catalog.filter((plugin) =>
    `${plugin.name} ${plugin.description} ${PLUGIN_TYPES.find((entry) => entry.id === plugin.type)?.label}`
      .toLocaleLowerCase()
      .includes(query)
  )
  const groups = PLUGIN_TYPES.filter((entry) => type === entry.id)
    .map((entry) => ({
      ...entry,
      plugins: matching.filter((plugin) => plugin.type === entry.id),
    }))
    .filter((entry) => entry.plugins.length)
  const installation = settings.installations[selected.id]
  const SelectedIcon = selected.icon

  const view = (plugin: Plugin) => {
    action.cancel()
    form.current?.reset()
    setError("")
    setSelected(plugin)
    setTransport(
      plugin.id === "filesystem" || plugin.id === "git" ? "stdio" : "http"
    )
    setOpen(true)
  }
  /** 离开详情立即取消预览动作并清空令牌，避免跨插件保留凭据。 */
  const changeOpen = (next: boolean) => {
    if (!next) {
      action.cancel()
      form.current?.reset()
      setError("")
    }
    setOpen(next)
  }
  const changeType = (value: unknown) => {
    if (typeof value !== "string") return
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.set("type", value)
      return next
    })
  }
  /** 只更新内存中的预览安装记录，不保存连接令牌或执行启动命令。 */
  const install = async () => {
    if (form.current && !form.current.reportValidity()) return
    const name =
      selected.id === "custom"
        ? String(new FormData(form.current!).get("name") ?? "").trim()
        : selected.name
    if (!name) return
    setError("")
    const result = await action.run((signal) => settings.client.install(signal))
    if (!result) return
    if ("error" in result) {
      setError(result.error)
      return
    }
    const plugin =
      selected.id === "custom"
        ? {
            ...customMcp,
            id: `custom-${crypto.randomUUID()}`,
            name,
            description: "自定义 MCP 连接",
            permissions: ["调用授权工具"],
          }
        : selected
    if (selected.id === "custom") {
      settings.setCustomPlugins((current) => [...current, plugin])
      setSelected(plugin)
    }
    settings.setInstallations((current) => ({
      ...current,
      [plugin.id]: { enabled: true },
    }))
    form.current?.reset()
    toast.success("已安装")
  }
  const toggle = () => {
    settings.setInstallations((current) => ({
      ...current,
      [selected.id]: { enabled: !current[selected.id].enabled },
    }))
  }
  const uninstall = () => {
    settings.setInstallations((current) => {
      const next = { ...current }
      delete next[selected.id]
      return next
    })
    setRemoving(false)
    toast.success("已卸载")
  }

  return (
    <>
      <Tabs value={type} onValueChange={changeType} className="gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="w-full max-w-sm">
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="搜索插件"
              aria-label="搜索插件"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <InputGroupAddon align="inline-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="清除插件搜索"
                  onClick={() => setSearch("")}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>
          {type === "mcp" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => view(customMcp)}
            >
              <PlusIcon aria-hidden="true" />
              添加自定义 MCP
            </Button>
          )}
        </div>
        <TabsList aria-label="插件类型" variant="line">
          {PLUGIN_TYPES.map((entry) => (
            <TabsTrigger key={entry.id} value={entry.id}>
              {entry.label}
              <span className="text-xs tabular-nums">
                {matching.filter((plugin) => plugin.type === entry.id).length}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={type} className="flex flex-col gap-4">
          {groups.map((group) => (
            <section
              key={group.id}
              aria-label={`${group.label}插件`}
              className="flex flex-col gap-3"
            >
              <Card size="sm">
                <CardContent>
                  <ItemGroup>
                    {group.plugins.map((plugin) => {
                      const Icon = plugin.icon
                      const installed = settings.installations[plugin.id]
                      return (
                        <Item
                          key={plugin.id}
                          role="listitem"
                          size="sm"
                          className="relative hover:bg-muted/50"
                        >
                          <button
                            type="button"
                            aria-label={`查看${plugin.name}详情`}
                            className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => view(plugin)}
                          />
                          <ItemMedia
                            variant="icon"
                            className="pointer-events-none"
                          >
                            <Icon aria-hidden="true" />
                          </ItemMedia>
                          <ItemContent className="pointer-events-none min-w-0">
                            <ItemTitle>
                              {plugin.name}
                              <Badge variant="outline">{group.label}</Badge>
                            </ItemTitle>
                            <ItemDescription className="line-clamp-1">
                              {plugin.description}
                            </ItemDescription>
                          </ItemContent>
                          <ItemActions className="relative">
                            <span className="pointer-events-none">
                              <Badge
                                variant={
                                  installed
                                    ? installed.enabled
                                      ? "success-light"
                                      : "warning-light"
                                    : "outline"
                                }
                              >
                                {installed
                                  ? installed.enabled
                                    ? "已安装"
                                    : "已安装（停用）"
                                  : "未安装"}
                              </Badge>
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant={installed ? "outline" : "default"}
                              onClick={() => view(plugin)}
                              aria-label={`${installed ? "管理" : "安装"}${plugin.name}`}
                            >
                              {installed ? "管理" : "安装"}
                            </Button>
                          </ItemActions>
                        </Item>
                      )
                    })}
                  </ItemGroup>
                </CardContent>
              </Card>
            </section>
          ))}
          {!groups.length && (
            <Empty role="status">
              <EmptyHeader>
                <EmptyMedia>
                  <BlocksIcon
                    aria-hidden="true"
                    className="size-6 text-muted-foreground"
                  />
                </EmptyMedia>
                <EmptyTitle>未找到插件</EmptyTitle>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSearch("")}
                >
                  清除搜索
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </TabsContent>
      </Tabs>
      <Sheet open={open} onOpenChange={changeOpen}>
        <SheetContent
          aria-describedby={undefined}
          className={SHEET_SHELL}
          style={{ "--sheet-width": "640px" } as CSSProperties}
          showCloseButton={false}
        >
          <div className="flex shrink-0 items-start justify-between gap-3 border-b px-5 py-4">
            <div className="flex items-center gap-2">
              <SelectedIcon aria-hidden="true" className="size-4" />
              <SheetTitle>{selected.name}</SheetTitle>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭插件详情"
              onClick={() => changeOpen(false)}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </div>
          <form
            ref={form}
            key={selected.id}
            onSubmit={(event) => {
              event.preventDefault()
              void install()
            }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-4 px-5 py-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    {
                      PLUGIN_TYPES.find((entry) => entry.id === selected.type)
                        ?.label
                    }
                  </Badge>
                  <Badge
                    variant={
                      installation
                        ? installation.enabled
                          ? "success-light"
                          : "warning-light"
                        : "outline"
                    }
                  >
                    {installation
                      ? installation.enabled
                        ? "已安装"
                        : "已安装（停用）"
                      : "未安装"}
                  </Badge>
                </div>
                {selected.description && (
                  <p className="text-sm text-muted-foreground">
                    {selected.description}
                  </p>
                )}
                {selected.permissions.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <h3 className="text-sm font-medium">所需权限</h3>
                    <ul className="flex flex-col gap-1">
                      {selected.permissions.map((permission) => (
                        <li
                          key={permission}
                          className="text-sm text-muted-foreground"
                        >
                          {permission}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {selected.type === "mcp" && !installation && (
                  <>
                    <Field>
                      <FieldLabel htmlFor={`${id}-name`}>名称</FieldLabel>
                      <Input
                        id={`${id}-name`}
                        name="name"
                        defaultValue={
                          selected.id === "custom" ? "" : selected.name
                        }
                        placeholder="输入 MCP 名称"
                        maxLength={100}
                        required
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`${id}-transport`}>
                        连接方式
                      </FieldLabel>
                      <Select
                        items={transports}
                        value={transport}
                        onValueChange={(value) => {
                          if (typeof value === "string") setTransport(value)
                        }}
                      >
                        <SelectTrigger
                          id={`${id}-transport`}
                          className="w-full"
                        >
                          <SelectValue placeholder="选择连接方式" />
                        </SelectTrigger>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            {transports.map((entry) => (
                              <SelectItem key={entry.value} value={entry.value}>
                                {entry.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                    <div
                      key={transport}
                      className="flex animate-in flex-col gap-4 duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] fade-in-0 motion-reduce:animate-none"
                    >
                      {transport === "http" ? (
                        <Field>
                          <FieldLabel htmlFor={`${id}-url`}>
                            服务地址
                          </FieldLabel>
                          <Input
                            id={`${id}-url`}
                            name="url"
                            type="url"
                            placeholder="https://example.com/mcp"
                            maxLength={2048}
                            required
                          />
                        </Field>
                      ) : (
                        <>
                          <Field>
                            <FieldLabel htmlFor={`${id}-command`}>
                              启动命令
                            </FieldLabel>
                            <Input
                              id={`${id}-command`}
                              name="command"
                              placeholder="例如：node"
                              maxLength={2048}
                              required
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor={`${id}-args`}>
                              启动参数
                            </FieldLabel>
                            <Input
                              id={`${id}-args`}
                              name="args"
                              placeholder="例如：/path/to/server.js"
                              maxLength={4096}
                            />
                          </Field>
                        </>
                      )}
                    </div>
                    <Field>
                      <FieldLabel htmlFor={`${id}-token`}>
                        访问令牌（选填）
                      </FieldLabel>
                      <Input
                        id={`${id}-token`}
                        name="token"
                        type="password"
                        autoComplete="new-password"
                        placeholder="输入访问令牌"
                        maxLength={4096}
                      />
                    </Field>
                  </>
                )}
                {error && (
                  <p role="alert" className="text-sm">
                    {error}
                  </p>
                )}
              </div>
            </ScrollArea>
            <div className={SHEET_FOOTER}>
              <div className="flex flex-wrap items-center gap-2">
                {installation ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={toggle}
                    >
                      {installation.enabled ? "停用" : "启用"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => setRemoving(true)}
                    >
                      卸载
                    </Button>
                  </>
                ) : (
                  <Button type="submit" size="sm" disabled={action.pending}>
                    {action.pending && <Spinner aria-label="正在安装" />}
                    {action.pending ? "安装中" : error ? "重试安装" : "安装"}
                  </Button>
                )}
              </div>
            </div>
          </form>
        </SheetContent>
      </Sheet>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>卸载{selected.name}？</AlertDialogTitle>
            <AlertDialogDescription>卸载后可重新安装。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={uninstall}>
              卸载
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
