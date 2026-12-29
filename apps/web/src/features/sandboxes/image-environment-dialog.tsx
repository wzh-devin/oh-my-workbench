import { useState } from "react"
import { SearchIcon, ToolboxIcon, XIcon } from "lucide-react"
import { Badge } from "@/components/reui/badge"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { RegionError } from "@/features/subapps/components/region-error"
import { useResource } from "@/features/subapps/model/use-resource"
import { displayNames, managerInfo, PackageIcon } from "./package-icon"
import { IMAGE_MANAGER, sandboxApi } from "./sandbox-api"

const sections = [
  { manager: IMAGE_MANAGER.MISE, label: "常用工具", icon: "" },
  { manager: IMAGE_MANAGER.NPM, ...managerInfo.npm },
  { manager: IMAGE_MANAGER.PIP, ...managerInfo.pip },
  { manager: IMAGE_MANAGER.APT, ...managerInfo.apt },
  { manager: IMAGE_MANAGER.APK, ...managerInfo.apt },
]

/** Load the image only while its dialog is mounted, independently of any workspace inventory. */
function ImageEnvironment({ image }: { image: string }) {
  const { data, loading, error, reload } = useResource(
    (signal) => sandboxApi.imagePackages(image, signal),
    [image]
  )
  const [query, setQuery] = useState("")
  const term = query.trim().toLowerCase()
  if (loading)
    return (
      <div role="status" aria-label="正在读取内置环境" className="grid gap-3">
        <Skeleton className="h-8" />
        <Skeleton className="h-36" />
      </div>
    )
  if (error)
    return <RegionError message={error} onRetry={() => void reload()} />
  if (!data) return null

  const matches = data.items
    .map((item) => ({
      ...item,
      title:
        item.manager === IMAGE_MANAGER.MISE &&
        Object.hasOwn(displayNames, item.name)
          ? displayNames[item.name]
          : item.name,
    }))
    .filter(
      (item) =>
        !term ||
        [item.title, item.name, item.version, item.manager].some((text) =>
          text.toLowerCase().includes(term)
        )
    )
  const groups = sections
    .map((section) => ({
      ...section,
      items: matches.filter((item) => item.manager === section.manager),
    }))
    .filter((group) => group.items.length)
  const expanded = term
    ? groups.map((group) => group.manager)
    : [groups[0]?.manager]

  return (
    <>
      {data.items.length > 0 && (
        <InputGroup className="shrink-0">
          <InputGroupInput
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索工具、软件包或版本"
            aria-label="搜索工具、软件包或版本"
          />
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                type="button"
                size="icon-xs"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
              >
                <XIcon aria-hidden />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
      )}
      {groups.length ? (
        <div className="@container min-h-0 overflow-y-auto overscroll-contain">
          <Accordion
            multiple
            key={String(Boolean(term)) + expanded.join("/")}
            defaultValue={expanded}
          >
            {groups.map(({ manager, label, icon, items }) => (
              <AccordionItem key={manager} value={manager}>
                <AccordionTrigger className="items-center gap-2 hover:no-underline">
                  {icon ? (
                    <PackageIcon name={icon} />
                  ) : (
                    <ToolboxIcon
                      aria-hidden
                      className="size-5 shrink-0 fill-sky-500 text-sky-900 dark:fill-sky-400 dark:text-sky-100"
                    />
                  )}
                  {label}
                  <Badge variant="outline">{items.length}</Badge>
                </AccordionTrigger>
                <AccordionContent>
                  <ul className="grid min-w-0 gap-x-4 gap-y-3 @sm:grid-cols-2 @lg:grid-cols-3">
                    {items.map((item) => (
                      <li
                        key={item.name + "/" + item.version}
                        className="flex min-w-0 items-center gap-2"
                      >
                        <PackageIcon
                          name={item.name}
                          manager={
                            manager === IMAGE_MANAGER.APK
                              ? IMAGE_MANAGER.APT
                              : manager
                          }
                        />
                        <div className="grid min-w-0 gap-0.5">
                          <span className="font-medium wrap-anywhere">
                            {item.title}
                          </span>
                          <code className="text-xs wrap-anywhere text-muted-foreground">
                            {item.version}
                          </code>
                        </div>
                      </li>
                    ))}
                  </ul>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2">
          <p role="status" className="text-muted-foreground">
            {term ? "没有匹配的工具或软件包" : "未检测到内置工具或软件包"}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => (term ? setQuery("") : void reload())}
          >
            {term ? "清除筛选" : "重新读取"}
          </Button>
        </div>
      )}
    </>
  )
}

/** Open a read-only inventory from the image name, leaving adjacent image actions independent. */
export function ImageEnvironmentDialog({ image }: { image: string }) {
  return (
    <Dialog>
      <DialogTrigger
        type="button"
        aria-label={`查看内置环境 · ${image}`}
        className="w-full min-w-0 cursor-pointer rounded-sm text-left font-mono font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none @xs:w-auto @xs:min-w-[22ch]"
      >
        <code className="block wrap-anywhere">{image}</code>
      </DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] min-w-0 flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 pr-6">
            内置环境
            <code className="min-w-0 font-mono text-xs font-normal wrap-anywhere text-muted-foreground">
              {image}
            </code>
          </DialogTitle>
        </DialogHeader>
        <ImageEnvironment image={image} />
      </DialogContent>
    </Dialog>
  )
}
