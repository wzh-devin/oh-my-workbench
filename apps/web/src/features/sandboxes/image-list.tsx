import { useState } from "react"
import { Link } from "react-router"
import {
  BoxesIcon,
  ChevronDownIcon,
  CopyIcon,
  FolderCodeIcon,
  LayersIcon,
  ChevronRightIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Empty, EmptyTitle } from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import type { SandboxCatalog } from "./sandbox-api"
import { SandboxHelp } from "@/features/agent/workspace/components/sandbox-help"
import { imageDescription } from "@/features/agent/workspace/model/sandbox-images"
import { ImageEnvironmentDialog } from "./image-environment-dialog"
import { ImageActions } from "./profile-dialog"
import { SandboxList } from "./sandbox-list"

type Grant = SandboxCatalog["managed"][number]

/** Mount links only for the open reference list so each search starts fresh. */
function ImageReferences({
  label,
  items,
  href,
}: {
  label: string
  items: { id: string; name: string }[]
  href: string
}) {
  const [query, setQuery] = useState("")
  const term = query.trim().toLowerCase()
  const matches = term
    ? items.filter((item) => item.name.toLowerCase().includes(term))
    : items

  return (
    <>
      <PopoverTitle className="sr-only">{label}</PopoverTitle>
      {(items.length > 8 || query) && (
        <InputGroup className="shrink-0">
          <InputGroupInput
            aria-label={"搜索" + label}
            placeholder={"搜索" + label}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          {query && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                type="button"
                size="icon-xs"
                aria-label="清空引用搜索"
                onClick={() => setQuery("")}
              >
                <XIcon aria-hidden />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
      )}
      <ScrollArea className="flex min-h-0 flex-col **:data-[slot=scroll-area-viewport]:overscroll-contain">
        {matches.length ? (
          <ul className="grid min-w-0 gap-1">
            {matches.map((item) => (
              <li key={item.id} className="min-w-0">
                <Link
                  to={href + encodeURIComponent(item.id)}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:transition-none"
                >
                  <span className="min-w-0 wrap-anywhere">{item.name}</span>
                  <ChevronRightIcon
                    aria-hidden
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p
            role="status"
            className="text-center text-sm text-muted-foreground"
          >
            没有匹配的{label}
          </p>
        )}
      </ScrollArea>
    </>
  )
}

/** Show image description previews and reference counts, including implicit defaults. */
export function ImageList({
  catalog,
  onSaved,
  busy,
  create,
  revoke,
}: {
  catalog: SandboxCatalog
  onSaved: () => void
  busy: boolean
  create: (image: string) => void
  revoke: (grant: Grant) => void
}) {
  const { images, managed, profiles, workspaces } = catalog
  if (!images.length)
    return (
      <Empty>
        <EmptyTitle>暂无工具镜像</EmptyTitle>
      </Empty>
    )

  // Omitted image names follow the first entry in the node's catalog.
  const entries = images.map((image) => {
    const grant = managed.find((item) => item.name === image)
    const references = [
      {
        label: "模板",
        icon: LayersIcon,
        href: "/sandboxes/profiles?profile=",
        items: profiles.filter(
          (item) => (item.environment.image || images[0]) === image
        ),
      },
      {
        label: "工作区",
        icon: FolderCodeIcon,
        href: "/sandboxes?workspace=",
        items: workspaces.filter(
          (item) => (item.environment.image || images[0]) === image
        ),
      },
    ].filter((group) => group.items.length > 0)
    return {
      image,
      grant,
      description: imageDescription(image, grant),
      references,
    }
  })
  return (
    <SandboxList
      items={entries}
      groups={{ preset: "节点预设", registered: "自定义" }}
      groupOf={(item) => (item.grant ? "registered" : "preset")}
      placeholder="搜索镜像、描述或摘要"
      searchText={(item) =>
        [item.image, item.description, item.grant?.digest].join(" ")
      }
    >
      {({ image, grant, description, references }) => (
        <Card key={image}>
          <CardContent className="@container flex min-w-0 flex-wrap items-center gap-4">
            <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
              <IconTile variant="frame">
                <BoxesIcon aria-hidden />
              </IconTile>
              <div className="@container flex min-h-12 min-w-0 flex-1 flex-col justify-center">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <ImageEnvironmentDialog image={image} />
                  <div className="flex items-center gap-1">
                    <Badge
                      variant={grant ? "success-light" : "outline"}
                      className="min-w-18"
                    >
                      {grant
                        ? "自定义"
                        : image === images[0]
                          ? "工作区默认"
                          : "节点预设"}
                    </Badge>
                    {grant ? (
                      <ImageActions
                        grant={grant}
                        busy={busy}
                        onSaved={onSaved}
                      />
                    ) : description ? (
                      <SandboxHelp
                        label={`查看描述 · ${image}`}
                        title={image}
                        openOnHover
                      >
                        {description}
                      </SandboxHelp>
                    ) : null}
                  </div>
                </div>
                {(grant || references.length > 0) && (
                  <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
                    {references.map(({ label, icon: Icon, items, href }) => (
                      <Popover key={label}>
                        <PopoverTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="-ml-2"
                            />
                          }
                          aria-label={`${label} ${items.length} · ${image}`}
                        >
                          <Icon aria-hidden className="@max-xs:hidden" />
                          {label} {items.length}
                          <ChevronDownIcon aria-hidden />
                        </PopoverTrigger>
                        <PopoverContent
                          align="start"
                          className="max-h-[min(--spacing(72),var(--available-height))] max-w-(--available-width)"
                        >
                          <ImageReferences
                            label={label}
                            items={items}
                            href={href}
                          />
                        </PopoverContent>
                      </Popover>
                    ))}
                    {grant && (
                      <div className="flex min-w-0 grow basis-28 items-center gap-1">
                        <code
                          title={grant.digest}
                          className="max-w-[19ch] truncate"
                        >
                          {grant.digest}
                        </code>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label="复制镜像摘要"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(grant.digest)
                              toast.success("已复制摘要")
                            } catch {
                              toast.error("复制失败，请手动复制")
                            }
                          }}
                        >
                          <CopyIcon aria-hidden />
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="flex w-full flex-wrap gap-2 @xl:w-auto">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => create(image)}
              >
                <PlusIcon aria-hidden />
                新建模板
              </Button>
              {grant && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => revoke(grant)}
                >
                  移除镜像
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </SandboxList>
  )
}
