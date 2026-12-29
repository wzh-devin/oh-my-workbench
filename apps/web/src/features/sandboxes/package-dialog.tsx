import { useState } from "react"
import {
  PACKAGE_ACTION,
  PACKAGE_MANAGER,
  PACKAGE_SCOPE,
  type PackageManager,
} from "@workbench/agent-tools/enums"
import { Check } from "lucide-react"
import { OptionSelect } from "@/components/shared/option-select"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxInput,
  ComboboxEmpty,
} from "@/components/ui/combobox"
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogContent,
  DialogFooter,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Item } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SandboxHelp } from "@/features/agent/workspace/components/sandbox-help"
import { useResource } from "@/features/subapps/model/use-resource"
import { RegionError } from "@/features/subapps/components/region-error"
import {
  packageScopes,
  sandboxApi,
  type SandboxWorkspace,
  type InstalledPackage,
  type PackageCoordinate,
} from "./sandbox-api"
import { managerInfo, displayNames, PackageIcon } from "./package-icon"

const choices = [
  PACKAGE_MANAGER.MISE,
  PACKAGE_MANAGER.APT,
  PACKAGE_MANAGER.NPM,
  PACKAGE_MANAGER.PIP,
]
const scopeChoices = [PACKAGE_SCOPE.WORKSPACE, PACKAGE_SCOPE.SHARED].map(
  (value) => ({ value, label: packageScopes[value] })
)
const labels = {
  [PACKAGE_MANAGER.MISE]: "开发工具",
  [PACKAGE_MANAGER.APT]: "Linux",
  [PACKAGE_MANAGER.NPM]: "npm",
  [PACKAGE_MANAGER.PIP]: "pip",
}
const instructions = {
  [PACKAGE_MANAGER.MISE]:
    "通过 mise 安装。新命令使用新版本，运行中的进程不变。",
  [PACKAGE_MANAGER.APT]:
    "用 APT 将软件和依赖解包到工作区。适用于 Debian 系命令行工具，不运行系统安装脚本或启动服务。",
  [PACKAGE_MANAGER.NPM]: "更新项目的 package.json 和锁文件，跳过安装脚本。",
  [PACKAGE_MANAGER.PIP]: "安装到项目的 .venv 虚拟环境，缺少时自动创建。",
}

/** Query on demand so opening the dialog or typing a name never starts a sandbox. */
function VersionPicker({
  id,
  project,
  manager,
  tool,
  version,
  change,
  busy,
}: {
  id: string
  project: string
  manager: PackageManager
  tool: string
  version: string
  change: (value: string) => void
  busy: boolean
}) {
  const [lookup, setLookup] = useState(false)
  const { data, loading, error, reload } = useResource(
    async (signal) => {
      if (!lookup) return []
      const result = await sandboxApi.packages(
        id,
        { action: PACKAGE_ACTION.VERSIONS, manager, name: tool, project },
        signal
      )
      if (result.error || !result.versions?.length)
        throw new Error(result.error || "软件源未返回版本，请手动输入")
      return result.versions
    },
    [lookup, manager, tool, id, project]
  )
  return (
    <div className="grid min-w-0 gap-2">
      <label htmlFor="package-version" className="font-medium">
        完整版本
      </label>
      <Combobox<string>
        items={data ?? []}
        inputValue={version}
        onInputValueChange={change}
        onValueChange={(value) => {
          if (value) change(value)
        }}
        onOpenChange={(v) => {
          if (v) setLookup(true)
        }}
        disabled={busy || !tool}
        limit={60}
      >
        <ComboboxInput
          id="package-version"
          maxLength={96}
          placeholder="选择或输入完整版本"
          disabled={busy || !tool}
        />
        <ComboboxContent>
          {loading ? (
            <Skeleton
              role="status"
              aria-label="查询可用版本"
              className="h-16"
            />
          ) : (
            <ComboboxEmpty>
              {error ? "可手动输入完整版本" : "无匹配版本，可手动输入"}
            </ComboboxEmpty>
          )}
          <ComboboxList>
            {(value: string) => (
              <ComboboxItem key={value} value={value}>
                {value}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {error && <RegionError message={error} onRetry={() => void reload()} />}
    </div>
  )
}

/** Show the installation target and instructions for the selected package manager in the header help. */
export function InstallDialog({
  workspace,
  project,
  preset,
  busy,
  failure,
  close,
  submit,
}: {
  workspace: SandboxWorkspace
  project: string
  preset?: InstalledPackage
  busy: boolean
  failure: string
  close: () => void
  submit: (data: PackageCoordinate) => void
}) {
  const [manager, setManager] = useState<PackageManager>(
    preset?.manager ?? PACKAGE_MANAGER.MISE
  )
  const [tool, setTool] = useState(preset?.name ?? "node")
  const [version, setVersion] = useState("")
  const [shared, setShared] = useState(preset?.scope === PACKAGE_SCOPE.SHARED)
  const scope =
    manager === PACKAGE_MANAGER.MISE && shared
      ? PACKAGE_SCOPE.SHARED
      : manager === PACKAGE_MANAGER.MISE || manager === PACKAGE_MANAGER.APT
        ? PACKAGE_SCOPE.WORKSPACE
        : PACKAGE_SCOPE.PROJECT
  const name = tool.trim()
  const destination =
    scope === PACKAGE_SCOPE.SHARED
      ? packageScopes[PACKAGE_SCOPE.SHARED]
      : scope === PACKAGE_SCOPE.PROJECT
        ? `${workspace.name} · /workspace${project && "/" + project}`
        : workspace.name
  const [attempt, setAttempt] = useState("")
  const selection = [manager, name, version.trim(), scope].join("/")
  const retry = failure && selection === attempt
  /** Never apply a previously selected release to another package. */
  function selectName(next: string) {
    if (next !== tool) {
      setTool(next)
      setVersion("")
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent
        className="max-h-dvh overflow-y-auto sm:max-w-lg"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>安装工具或包</DialogTitle>
            <SandboxHelp label="查看安装说明" title={destination} openOnHover>
              {scope === PACKAGE_SCOPE.SHARED
                ? "使用相同镜像的所有工作区只读共享。工作区指定的版本优先。"
                : instructions[manager]}
            </SandboxHelp>
          </div>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (busy || !name || !version.trim()) return
            setAttempt(selection)
            submit({ manager, name, version: version.trim(), scope })
          }}
        >
          <Tabs
            value={manager}
            onValueChange={(value) => {
              const next = choices.find((m) => m === value)
              if (!next || next === manager) return
              setManager(next)
              setTool("")
              setVersion("")
              setShared(false)
            }}
          >
            <TabsList className="w-full" aria-label="包管理器">
              {choices.map((m) => (
                <TabsTrigger key={m} value={m} disabled={busy}>
                  {labels[m]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div
            key={manager}
            className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3"
          >
            {managerInfo[manager].names.map((value) => (
              <Item
                key={value}
                size="xs"
                variant={name === value ? "muted" : "outline"}
                className="min-w-0 cursor-pointer flex-nowrap hover:bg-muted"
                render={
                  <button
                    type="button"
                    aria-pressed={name === value}
                    disabled={busy}
                    onClick={() => selectName(value)}
                  />
                }
              >
                <PackageIcon name={value} manager={manager} />
                <span className="min-w-0 truncate">
                  {displayNames[value] ?? value}
                </span>
                {value === name && (
                  <Check aria-hidden className="ml-auto size-3.5" />
                )}
              </Item>
            ))}
          </div>
          <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-2 font-medium">
              工具或包名
              <Input
                required
                maxLength={152}
                value={tool}
                disabled={busy}
                placeholder={"如 " + managerInfo[manager].names[0]}
                onChange={(e) => selectName(e.target.value)}
              />
            </label>
            <VersionPicker
              key={manager + "/" + name}
              id={workspace.id}
              project={project}
              manager={manager}
              tool={name}
              version={version}
              change={setVersion}
              busy={busy}
            />
          </div>
          {manager === PACKAGE_MANAGER.MISE && (
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">安装范围</span>
              <OptionSelect
                label="可用范围"
                value={shared ? PACKAGE_SCOPE.SHARED : PACKAGE_SCOPE.WORKSPACE}
                options={scopeChoices}
                disabled={busy}
                onValueChange={(v) => setShared(v === PACKAGE_SCOPE.SHARED)}
              />
            </div>
          )}
          {retry && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={close}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={busy || !name || !version.trim()}
            >
              {busy ? (
                <>
                  <Spinner aria-hidden className="motion-reduce:animate-none" />
                  正在安装…
                </>
              ) : retry ? (
                "重试"
              ) : (
                "确认安装"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
