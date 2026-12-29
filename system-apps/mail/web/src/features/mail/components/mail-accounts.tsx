import { useId, useState } from "react"
import { Link } from "react-router"
import {
  Clock3Icon,
  InboxIcon,
  MailPlusIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchXIcon,
} from "lucide-react"
import { Badge } from "@/components/reui/badge"
import { IconTile } from "@/components/reui/icon-tile"
import { OptionSelect } from "@/components/shared/option-select"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { FieldHelp } from "@/features/settings/components/sections/field-help"
import {
  EmptyState,
  ListSearch,
  StatusBadge,
} from "@/features/workbench/components/components"
import {
  ACCOUNT_ORDER,
  MAIL_ACCOUNT_LIMIT,
  formatMailTime,
  type AccountOrder,
  type MailAccount,
} from "../model/model"
import { saveMailAccount, syncMailAccount, useMail } from "../model/store"
import { MailProviderIcon } from "./mail-provider-icon"

const orders = [
  { value: ACCOUNT_ORDER.ADDED, label: "添加顺序" },
  { value: ACCOUNT_ORDER.NAME_ASC, label: "名称升序" },
  { value: ACCOUNT_ORDER.NAME_DESC, label: "名称降序" },
  { value: ACCOUNT_ORDER.SYNC_DESC, label: "最近同步" },
  { value: ACCOUNT_ORDER.SYNC_ASC, label: "最早同步" },
]

/** 保留服务端的添加顺序，按时间排序时将尚未同步的邮箱放在末尾。 */
function visibleAccounts(
  accounts: MailAccount[],
  search: string,
  order: AccountOrder
) {
  const query = search.trim().toLowerCase()
  const items = accounts.filter(({ name, email, provider }) =>
    [name, email, provider].some((text) => text.toLowerCase().includes(query))
  )
  if (order === ACCOUNT_ORDER.ADDED) return items
  return items.sort((a, b) => {
    if (order === ACCOUNT_ORDER.NAME_ASC || order === ACCOUNT_ORDER.NAME_DESC)
      return (
        a.name.localeCompare(b.name, "zh-CN", { numeric: true }) *
        (order === ACCOUNT_ORDER.NAME_ASC ? 1 : -1)
      )
    if (!a.lastSync || !b.lastSync)
      return Number(!a.lastSync) - Number(!b.lastSync)
    return (
      (Date.parse(a.lastSync) - Date.parse(b.lastSync)) *
      (order === ACCOUNT_ORDER.SYNC_DESC ? -1 : 1)
    )
  })
}

type AccountActions = {
  onEdit: (id: string) => void
  onOpen: () => void
}

/** 账号信息和常用操作保持相邻，暂停或保存时避免重复发起同步。 */
function AccountCard({
  account,
  onEdit,
  onOpen,
  busy,
  syncing,
}: AccountActions & {
  account: MailAccount
  busy: boolean
  syncing: boolean
}) {
  const id = useId()
  const { name, email, enabled, lastSync, unread, total } = account
  const syncLabel = syncing ? "同步中" : account.error ? "重试" : "同步"
  return (
    <Card>
      <CardContent className="flex min-w-0 flex-col gap-3 @md:flex-row @md:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <IconTile variant="frame">
            <MailProviderIcon provider={account.provider} />
            <span className="sr-only">{account.provider}</span>
          </IconTile>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <h3
                className="truncate font-semibold tracking-tight"
                title={name}
              >
                {name}
              </h3>
              <div className="flex shrink-0 items-center">
                <StatusBadge status={account.status} />
                {account.error && (
                  <FieldHelp label={name + "连接异常"}>
                    {account.error}
                  </FieldHelp>
                )}
              </div>
            </div>
            <span className="text-xs wrap-anywhere text-muted-foreground">
              {email}
            </span>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 @max-md:*:flex-1">
          {enabled && (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy || syncing}
              aria-label={syncLabel + "：" + name}
              onClick={() => void syncMailAccount(account.id)}
            >
              {syncing ? (
                <Spinner
                  className="motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <RefreshCwIcon aria-hidden="true" />
              )}
              {syncLabel}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={busy}
            aria-label={"编辑：" + name}
            onClick={() => onEdit(account.id)}
          >
            <PencilIcon aria-hidden="true" />
            编辑
          </Button>
        </div>
      </CardContent>
      <CardFooter className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-xs tabular-nums @xl:grid-cols-[auto_1fr_auto] @xl:gap-x-4">
        <Link
          to={"?account=" + account.id}
          onClick={onOpen}
          aria-label={`打开${name}收件箱，共 ${total} 封，${unread} 封未读`}
          className="inline-flex w-fit max-w-full flex-wrap items-center gap-1.5 underline-offset-4 hover:underline focus-visible:underline"
        >
          <InboxIcon className="size-3.5" aria-hidden="true" />
          <span>
            收件箱{" "}
            <span className={unread > 0 ? "@max-xs:sr-only" : undefined}>
              {total}
            </span>
          </span>
          {unread > 0 && <Badge variant="secondary">{unread} 未读</Badge>}
        </Link>
        <span className="order-last col-span-2 inline-flex items-center gap-1.5 text-muted-foreground @xl:order-none @xl:col-span-1">
          <Clock3Icon className="size-3.5" aria-hidden="true" />
          {lastSync ? (
            <time dateTime={lastSync}>上次同步 {formatMailTime(lastSync)}</time>
          ) : (
            "尚未同步"
          )}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center">
            <Label htmlFor={id} className="cursor-pointer text-xs">
              <span className="sr-only">{name}</span>自动同步
            </Label>
            <FieldHelp label={name + "自动同步"}>
              关闭后暂停此邮箱的自动和手动同步。已同步的邮件仍可查看，重新开启会立即同步。
            </FieldHelp>
          </div>
          <Switch
            id={id}
            checked={enabled}
            disabled={busy}
            onCheckedChange={(next) =>
              void saveMailAccount(
                { name, enabled: next, version: account.version },
                account.id
              )
            }
          />
        </div>
      </CardFooter>
    </Card>
  )
}

/** 使用账号数上限内的完整列表，多账号时提供本地检索、排序和批量同步。 */
export function MailAccounts({
  onAdd,
  onEdit,
  onOpen,
}: AccountActions & { onAdd: () => void }) {
  const {
    status,
    overview: { accounts },
    busyIds,
  } = useMail()
  const [search, setSearch] = useState("")
  const [order, setOrder] = useState<AccountOrder>(ACCOUNT_ORDER.ADDED)
  const multiple = accounts.length > 1
  const shown = visibleAccounts(accounts, search, order)
  const pendingSync = new Set(
    accounts
      .filter(
        (account) =>
          account.enabled &&
          (account.syncing || busyIds.includes("sync:" + account.id))
      )
      .map((account) => account.id)
  )
  const available = accounts.filter(
    (account) =>
      account.enabled &&
      !busyIds.includes(account.id) &&
      !pendingSync.has(account.id)
  )
  const allSyncing = pendingSync.size > 0 && !available.length
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="@container mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-6 sm:py-10">
        {status === "loading" ? (
          <div
            role="status"
            aria-label="正在读取邮箱账号"
            className="flex flex-col gap-4"
          >
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : accounts.length === 0 ? (
          <Card>
            <EmptyState
              title="还没有邮箱账号"
              icon={MailPlusIcon}
              action="添加邮箱"
              onAction={onAdd}
            />
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="mr-auto flex items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight">
                  已添加邮箱
                </h2>
                <Badge variant="secondary" className="tabular-nums">
                  {accounts.length} / {MAIL_ACCOUNT_LIMIT}
                </Badge>
              </div>
              {multiple && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!available.length}
                  onClick={() => {
                    for (const account of available)
                      void syncMailAccount(account.id)
                  }}
                >
                  {allSyncing ? (
                    <Spinner
                      className="motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  ) : (
                    <RefreshCwIcon aria-hidden="true" />
                  )}
                  <span className="@max-[340px]:sr-only">
                    {allSyncing ? "同步中" : "全部同步"}
                  </span>
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={accounts.length >= MAIL_ACCOUNT_LIMIT}
                onClick={onAdd}
              >
                <PlusIcon aria-hidden="true" />
                添加邮箱
              </Button>
            </div>
            {multiple && (
              <div className="flex items-center gap-2">
                <ListSearch
                  label="搜索邮箱"
                  placeholder="名称或地址"
                  value={search}
                  onChange={setSearch}
                  className="min-w-0 flex-1"
                />
                <OptionSelect<AccountOrder>
                  value={order}
                  label="邮箱排序"
                  size="default"
                  className="w-36"
                  options={orders}
                  onValueChange={setOrder}
                />
              </div>
            )}
            {shown.length === 0 ? (
              <Card>
                <EmptyState
                  title="没有匹配的邮箱"
                  icon={SearchXIcon}
                  action="清除搜索"
                  onAction={() => setSearch("")}
                />
              </Card>
            ) : (
              <ul className="flex flex-col gap-4">
                {shown.map((account) => (
                  <li key={account.id}>
                    <AccountCard
                      account={account}
                      busy={busyIds.includes(account.id)}
                      syncing={pendingSync.has(account.id)}
                      onOpen={onOpen}
                      onEdit={onEdit}
                    />
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  )
}
