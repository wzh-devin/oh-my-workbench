import {
  BlocksIcon,
  BookOpenIcon,
  BotIcon,
  CalendarIcon,
  ChartColumnIcon,
  ClockIcon,
  CircleHelpIcon,
  CodeIcon,
  DatabaseIcon,
  FilesIcon,
  FolderIcon,
  GlobeIcon,
  ImageIcon,
  ListChecksIcon,
  ListTodoIcon,
  type LucideIcon,
  MailIcon,
  MessageSquareIcon,
  MusicIcon,
  NotebookPenIcon,
  SettingsIcon,
  StarIcon,
  TerminalIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
  PopoverDescription,
} from "@/components/ui/popover"
import {
  APP_ICON,
  PNG_ICON_PREFIX,
  type AppIconName,
  type CatalogOffer,
  type MarketEntry,
  type NavigationApp,
  type SubAppSummary,
} from "../model/types"

const glyphs = {
  [APP_ICON.NOTEBOOK_PEN]: NotebookPenIcon,
  [APP_ICON.LIST_CHECKS]: ListChecksIcon,
  [APP_ICON.LIST_TODO]: ListTodoIcon,
  [APP_ICON.CALENDAR]: CalendarIcon,
  [APP_ICON.CLOCK]: ClockIcon,
  [APP_ICON.FOLDER]: FolderIcon,
  [APP_ICON.FILES]: FilesIcon,
  [APP_ICON.MAIL]: MailIcon,
  [APP_ICON.BOOK_OPEN]: BookOpenIcon,
  [APP_ICON.DATABASE]: DatabaseIcon,
  [APP_ICON.GLOBE]: GlobeIcon,
  [APP_ICON.CHART_COLUMN]: ChartColumnIcon,
  [APP_ICON.TERMINAL]: TerminalIcon,
  [APP_ICON.CODE]: CodeIcon,
  [APP_ICON.BOT]: BotIcon,
  [APP_ICON.IMAGE]: ImageIcon,
  [APP_ICON.MUSIC]: MusicIcon,
  [APP_ICON.MESSAGE_SQUARE]: MessageSquareIcon,
  [APP_ICON.SETTINGS]: SettingsIcon,
  [APP_ICON.STAR]: StarIcon,
} satisfies Record<AppIconName, LucideIcon>

/** 按应用清单渲染受支持的图标。 */
export function AppIcon({
  app,
  className,
}: {
  className?: string
  app: MarketEntry | CatalogOffer | SubAppSummary | NavigationApp
}) {
  const { icon } = app
  if (icon?.startsWith(PNG_ICON_PREFIX)) {
    // 使用与 Lucide 相同的 SVG 外框，沿用侧栏和图标容器各自的尺寸。
    return (
      <svg
        className={className}
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="24"
        height="24"
      >
        <image href={icon} width="24" height="24" />
      </svg>
    )
  }
  const Icon =
    icon && Object.hasOwn(glyphs, icon)
      ? glyphs[icon as AppIconName]
      : BlocksIcon
  return <Icon className={className} aria-hidden="true" />
}

/** 在应用标识旁按需展示简介，未填写的应用不留占位。 */
export function AppSummaryHelp({ app }: { app: SubAppSummary }) {
  const summary = app.summary?.trim()
  if (!summary) return null
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="shrink-0 text-muted-foreground"
            aria-label={`查看${app.name}的简介`}
          />
        }
      >
        <CircleHelpIcon aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-[calc(100vw-2rem)]">
        <PopoverTitle className="wrap-anywhere">{app.name}</PopoverTitle>
        <PopoverDescription className="wrap-anywhere whitespace-pre-wrap">
          {summary}
        </PopoverDescription>
      </PopoverContent>
    </Popover>
  )
}
