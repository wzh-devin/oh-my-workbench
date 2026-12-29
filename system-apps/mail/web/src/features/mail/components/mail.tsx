import {
  SelectionCount,
  useRecordSelection,
} from "@workbench/ui/use-record-selection"
import { Checkbox } from "@/components/ui/checkbox"
import { useViewMotion } from "@workbench/ui/use-view-motion"
import { MailProxySettings } from "./proxy-settings"
import { MailNotificationSettings } from "./push-settings"
import { activateResource } from "@/lib/requests/invalidation"
import { useEffect, useCallback, useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router"
import { toast } from "sonner"
import {
  BellIcon,
  NetworkIcon,
  MailIcon,
  ArchiveIcon,
  CheckCheckIcon,
  EllipsisIcon,
  PaperclipIcon,
  PlusIcon,
  RefreshCwIcon,
  StarIcon,
  ArrowDownIcon,
  ArrowUpIcon,
} from "lucide-react"
import type { PaginationState, SortingState } from "@tanstack/react-table"
import { Badge } from "@/components/reui/badge"
import { RuleFilters } from "@workbench/rules-react"
import { useRuleQuery } from "@workbench/rules-react/editor"
import { createFilterQuery } from "@workbench/rules-react/query"
import { Button } from "@/components/ui/button"
import { cn } from "cn"
import { Skeleton } from "@/components/ui/skeleton"
import {
  TableToolbar,
  useCompactTable,
  WorkbenchNavigation,
  EmptyState,
  WorkbenchScreen,
} from "@/features/workbench/components/components"
import { MailAccounts } from "./mail-accounts"
import {
  RecordHint,
  RecordsGrid,
  type RecordColumn,
} from "@/features/workbench/components/records-grid"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { mailFilterFields } from "./filter-fields"
import { useMessagePage } from "../hooks/use-message-page"
import { mailFilterRule } from "../model/filters"
import { formatMailTime, type Message } from "../model/model"
import {
  bulkMailMessages,
  changeMailMessage,
  loadMail,
  syncMailAccount,
  useMail,
} from "../model/store"
import { MailAccountDialog } from "./account-dialog"
import { MailDetail } from "./mail-detail"
import { MailProviderIcon } from "./mail-provider-icon"

/** 当前邮箱按页读取邮件，侧栏和批量操作保留完整查询范围。 */
export function Mail() {
  const mail = useMail()
  useEffect(() => {
    const release = activateResource("mail")
    if (mail.userId) void loadMail()
    return release
  }, [mail.userId])
  const accounts = mail.overview.accounts
  const [params, setParams] = useSearchParams()
  const accountId = params.get("account") ?? "all"
  const syncing = accounts.some(
    (account) =>
      (accountId === "all" || account.id === accountId) &&
      (account.syncing || mail.busyIds.includes(`sync:${account.id}`))
  )
  const requested = params.get("view")
  const view =
    requested === "notifications" ||
    requested === "proxy" ||
    requested === "accounts" ||
    requested === "archived"
      ? requested
      : "inbox"
  const settings =
    view === "notifications" || view === "proxy" || view === "accounts"
  const [search, setSearch] = useState("")
  const { query, rule, setQuery } = useRuleQuery(mailFilterRule, toast.error)
  const [configuring, setConfiguring] = useState<string | null>(null)
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 15,
  })
  const { compact, measure } = useCompactTable()
  const [sorting, setSorting] = useState<SortingState>([
    { id: "receivedAt", desc: true },
  ])
  const fields = useMemo(() => mailFilterFields(accounts), [accounts])
  const sort =
    sorting[0]?.id === "subject"
      ? "subject"
      : sorting[0]?.desc === false
        ? "oldest"
        : "newest"
  const scope = {
    accountId,
    searchText: search,
    filterQuery: rule,
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    sort,
    archived: view === "archived",
  } as const
  /** 切换筛选或排序后回到首页，保留每页条数。 */
  const resetPage = useCallback(
    () => setPagination((current) => ({ ...current, pageIndex: 0 })),
    [setPagination]
  )
  const { result, status, retry } = useMessagePage(
    scope,
    mail.revision,
    !settings && mail.status === "ready",
    resetPage,
    mail.userId
  )
  const content = useViewMotion(
    JSON.stringify([view, accountId]),
    !settings && status === "loading"
  )
  const selection = useRecordSelection(
    settings ? [] : result.messages,
    Checkbox,
    (message) => message.subject || "无主题"
  )
  const selectedCount = selection.ids.length
  /** 勾选后沿用筛选范围，并把批量修改限定在所选邮件内。 */
  const bulk = async (action: "read" | "archive-read") => {
    try {
      const filterQuery = mailFilterRule(query, true)
      const saved = await bulkMailMessages(
        { ...scope, filterQuery },
        action,
        selectedCount ? selection.ids : undefined
      )
      if (saved) {
        selection.clear()
        toast.success(
          `已${action === "read" ? "标记已读" : "归档"} ${saved.affected} 封邮件`
        )
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "请检查筛选条件")
    }
  }
  /** 清空搜索与规则，并从第一页显示完整结果。 */
  const clearFilters = () => {
    setSearch("")
    setQuery(createFilterQuery())
    resetPage()
  }
  const refresh = () => {
    for (const account of accounts.filter(
      (item) => item.enabled && (accountId === "all" || accountId === item.id)
    ))
      void syncMailAccount(account.id)
  }
  const title = {
    notifications: "通知设置",
    proxy: "网络代理",
    accounts: "邮箱账号",
    archived: "归档",
    inbox: accounts.find((item) => item.id === accountId)?.name ?? "收件箱",
  }[view]
  const columns: RecordColumn<Message>[] = [
    {
      accessorKey: "sender",
      header: "发件人",
      size: 160,
      cell: ({ row }) => (
        <span
          className={cn(
            "block truncate text-sm",
            !row.original.read && "font-medium"
          )}
          title={`${row.original.sender} <${row.original.address}>`}
        >
          {row.original.sender}
        </span>
      ),
    },
    {
      accessorKey: "subject",
      header: "主题",
      size: compact ? 200 : 320,
      enableSorting: true,
      meta: { fillWidth: true },
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-1">
            <Link
              to={`?${new URLSearchParams({ ...Object.fromEntries(params), message: row.original.id })}`}
              className={cn(
                "min-w-0 truncate text-sm underline-offset-4 outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring",
                !row.original.read && "font-medium"
              )}
              title={row.original.subject}
            >
              {row.original.subject || "无主题"}
            </Link>
            {compact && row.original.attachmentCount > 0 && (
              <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                <PaperclipIcon aria-label="附件" className="size-3.5" />
                {row.original.attachmentCount}
              </span>
            )}
            {row.original.preview && (
              <RecordHint label={`查看摘要：${row.original.subject}`}>
                {row.original.preview}
              </RecordHint>
            )}
          </div>
          {compact && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span
                className="min-w-0 flex-1 truncate"
                title={row.original.sender + " <" + row.original.address + ">"}
              >
                {row.original.sender} ·{" "}
                {
                  accounts.find((item) => item.id === row.original.accountId)
                    ?.name
                }
              </span>
              {!row.original.read && (
                <span className="shrink-0 text-foreground">未读</span>
              )}
              <time
                dateTime={row.original.receivedAt}
                className="shrink-0 tabular-nums"
              >
                {formatMailTime(row.original.receivedAt)}
              </time>
            </div>
          )}
        </div>
      ),
    },
    {
      accessorKey: "accountId",
      header: "来源邮箱",
      size: 120,
      cell: ({ row }) => (
        <span className="block truncate text-xs text-muted-foreground">
          {accounts.find((item) => item.id === row.original.accountId)?.name}
        </span>
      ),
    },
    {
      id: "read",
      header: "状态",
      size: 88,
      cell: ({ row }) => (
        <Badge variant={row.original.read ? "secondary" : "primary-light"}>
          {row.original.read ? "已读" : "未读"}
        </Badge>
      ),
    },
    {
      accessorKey: "receivedAt",
      header: "收件时间",
      enableSorting: true,
      dataType: "datetime",
    },
    {
      id: "attachments",
      header: "附件",
      size: 68,
      meta: { align: "center" },
      cell: ({ row }) =>
        row.original.attachmentCount ? (
          <span className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
            <PaperclipIcon className="size-3.5" aria-hidden="true" />
            {row.original.attachmentCount}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        ),
    },
    // 星标放在行尾，空列表和窄屏都不在首个可见标题前留空列。
    {
      id: "starred",
      header: () => <span className="sr-only">星标</span>,
      size: 56,
      meta: { align: "center" },
      cell: ({ row }) => (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={`${row.original.starred ? "取消星标" : "添加星标"}：${row.original.subject}`}
          aria-pressed={row.original.starred}
          className={
            row.original.starred
              ? undefined
              : "[@media(hover:hover)]:opacity-0 group-hover/entry:opacity-100 group-focus-within/entry:opacity-100 group-focus-within/entry:transition-none motion-reduce:transition-none"
          }
          disabled={mail.busyIds.includes(row.original.id)}
          onClick={() =>
            void changeMailMessage(row.original, {
              starred: !row.original.starred,
            })
          }
        >
          <StarIcon
            className={
              row.original.starred
                ? "fill-foreground text-foreground"
                : "text-muted-foreground"
            }
            aria-hidden="true"
          />
        </Button>
      ),
    },
  ]
  return (
    <>
      <WorkbenchNavigation
        title="邮箱"
        sections={[
          {
            id: "mail",
            title: "邮件",
            items: [
              {
                id: "all",
                label: "收件箱",
                icon: <MailIcon aria-hidden="true" />,
                badge: mail.overview.unread,
              },
              {
                id: "archived",
                label: "归档",
                icon: <ArchiveIcon aria-hidden="true" />,
              },
            ],
          },
          {
            id: "accounts",
            title: "邮箱",
            items: accounts.map((account) => ({
              id: account.id,
              label: account.name,
              icon: <MailProviderIcon provider={account.provider} />,
              badge: account.unread,
            })),
          },
          {
            id: "manage",
            title: "管理",
            items: [
              {
                id: "accounts",
                label: "邮箱账号",
                icon: <MailIcon aria-hidden="true" />,
                badge: accounts.length,
              },
              {
                id: "notifications",
                label: "通知设置",
                icon: <BellIcon aria-hidden="true" />,
              },
              {
                id: "proxy",
                label: "网络代理",
                icon: <NetworkIcon aria-hidden="true" />,
              },
            ],
          },
        ].filter((section) => section.items.length > 0)}
        activeItem={view === "inbox" ? accountId : view}
        onItemChange={(id) => {
          retry()
          resetPage()
          setParams(
            id === "accounts" || id === "notifications" || id === "proxy"
              ? { view: id }
              : id === "archived"
                ? { view: "archived" }
                : id === "all"
                  ? {}
                  : { account: id }
          )
        }}
      />
      <WorkbenchScreen
        contentRef={content}
        title={title}
        actions={
          !settings && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={refresh}
                disabled={
                  syncing ||
                  !accounts.some(
                    (item) =>
                      item.enabled &&
                      (accountId === "all" || item.id === accountId)
                  )
                }
              >
                <RefreshCwIcon aria-hidden="true" />
                <span className="inline-grid">
                  <span
                    aria-hidden="true"
                    className="invisible col-start-1 row-start-1"
                  >
                    同步中
                  </span>
                  <span className="col-start-1 row-start-1">
                    {syncing ? "同步中" : "同步"}
                  </span>
                </span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setConfiguring("new")}
              >
                <PlusIcon aria-hidden="true" />
                添加邮箱
              </Button>
            </>
          )
        }
      >
        {mail.status === "error" ? (
          <EmptyState
            title="邮箱加载失败"
            action="重试"
            onAction={() => void loadMail()}
          />
        ) : view === "accounts" ? (
          <MailAccounts
            key={mail.userId}
            onEdit={setConfiguring}
            onOpen={clearFilters}
            onAdd={() => setConfiguring("new")}
          />
        ) : mail.status === "loading" ? (
          <div
            className="flex flex-col gap-3 p-4"
            role="status"
            aria-label="正在读取邮箱"
          >
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-9 w-full" />
            ))}
          </div>
        ) : view === "proxy" ? (
          <MailProxySettings key={mail.userId} />
        ) : view === "notifications" ? (
          <MailNotificationSettings onAdd={() => setConfiguring("new")} />
        ) : (
          <>
            <TableToolbar
              label="搜索邮件"
              placeholder="搜索主题、发件人"
              value={search}
              measure={measure}
              onChange={(next) => {
                setSearch(next)
                resetPage()
              }}
            >
              {compact && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={
                    sort === "newest" ? "按最早收件排序" : "按最新收件排序"
                  }
                  onClick={() => {
                    setSorting([{ id: "receivedAt", desc: sort !== "newest" }])
                    resetPage()
                  }}
                >
                  {sort === "newest" ? (
                    <ArrowDownIcon aria-hidden="true" />
                  ) : sort === "oldest" ? (
                    <ArrowUpIcon aria-hidden="true" />
                  ) : null}
                  收件时间
                </Button>
              )}
              <RuleFilters
                fields={fields}
                query={query}
                onQueryChange={(next) => {
                  if (setQuery(next)) resetPage()
                }}
                labels={{
                  filtersLabel: "邮件规则",
                  builderEmpty: "全部邮件",
                  showRecords: "筛选邮件",
                }}
              />
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size={selectedCount ? "sm" : "icon-sm"}
                      variant="outline"
                      aria-label={selectedCount ? "批量邮件操作" : "邮件功能"}
                    />
                  }
                >
                  <EllipsisIcon aria-hidden="true" />
                  {selectedCount > 0 && (
                    <SelectionCount count={selectedCount} />
                  )}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {status === "error" && result.messages.length > 0 && (
                    <DropdownMenuItem onClick={retry}>
                      <RefreshCwIcon aria-hidden="true" />
                      重试加载
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    disabled={
                      !result.total || mail.busyIds.includes("messages:bulk")
                    }
                    onClick={() => void bulk("read")}
                  >
                    <CheckCheckIcon aria-hidden="true" />
                    {selectedCount ? "所选标为已读" : "全部已读"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={
                      !result.total ||
                      view === "archived" ||
                      mail.busyIds.includes("messages:bulk")
                    }
                    onClick={() => void bulk("archive-read")}
                  >
                    <ArchiveIcon aria-hidden="true" />
                    {selectedCount ? "归档所选已读邮件" : "归档已读邮件"}
                  </DropdownMenuItem>
                  {selectedCount > 0 && (
                    <DropdownMenuItem onClick={selection.clear}>
                      取消选择
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </TableToolbar>
            <RecordsGrid
              records={result.messages}
              columns={[
                selection.column,
                ...columns.filter(
                  (column) =>
                    !compact ||
                    column.id === "starred" ||
                    ("accessorKey" in column &&
                      column.accessorKey === "subject")
                ),
              ]}
              loading={status === "loading"}
              failed={status === "error"}
              server={{
                total: result.total,
                pagination,
                onPaginationChange: setPagination,
                sorting,
                /** 收件时间在升降序间切换，主题仅支持升序，再次点击回到最新收件。 */
                onSortingChange: (next) => {
                  const [order] =
                    typeof next === "function" ? next(sorting) : next
                  if (!order) setSorting([{ id: "receivedAt", desc: false }])
                  else if (order.id === "subject" && order.desc)
                    setSorting([{ id: "receivedAt", desc: true }])
                  else setSorting([order])
                  resetPage()
                },
              }}
              empty={
                <EmptyState
                  title={status === "error" ? "邮件加载失败" : "这里还没有邮件"}
                  action={
                    status === "error"
                      ? "重试"
                      : accounts.length
                        ? "清除筛选"
                        : "添加邮箱"
                  }
                  onAction={
                    status === "error"
                      ? retry
                      : accounts.length
                        ? clearFilters
                        : () => setConfiguring("new")
                  }
                />
              }
            />
          </>
        )}
      </WorkbenchScreen>
      <MailDetail
        key={mail.userId}
        id={params.get("message")}
        onClose={() => {
          const next = new URLSearchParams(params)
          next.delete("message")
          setParams(next)
        }}
      />
      {configuring && (
        <MailAccountDialog
          source={accounts.find((account) => account.id === configuring)}
          onClose={() => setConfiguring(null)}
        />
      )}
    </>
  )
}
