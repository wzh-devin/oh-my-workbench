import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react"
import { Menu as BaseMenu } from "@base-ui/react/menu"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GaugeIcon,
  LayersIcon,
  SearchIcon,
} from "lucide-react"
import { motionTokens } from "@/components/arc/lib/motion-tokens"
import styles from "./model-picker.module.css"

const { spring, duration, ease } = motionTokens
const settle = { ...motionTokens.spring.snappy } as const
const standard = [...ease.standard] as [number, number, number, number]

type Page = "main" | "effort" | "more"

const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(" ")

export interface ModelPickerProvider {
  id: string
  name: string
  renderMark: (className?: string) => ReactNode
}

export interface ModelPickerModel {
  id: string
  name: string
  providerId: string
  renderMark?: ModelPickerProvider["renderMark"]
  blurb?: string
  tag?: string
}

export interface ModelPickerEffortOption<T extends string = string> {
  value: T
  label: string
  shortLabel: string
  description: string
  isDefault?: boolean
}

export interface ModelPickerProps<TEffort extends string = string> {
  models: ModelPickerModel[]
  providers: ModelPickerProvider[]
  featuredIds?: string[]
  value: string
  onValueChange: (id: string) => void
  effort?: TEffort
  effortOptions?: ModelPickerEffortOption<TEffort>[]
  onEffortChange?: (effort: TEffort) => void
  className?: string
}

/** 渲染供应商或模型图标，缺失时回退首字母徽标。 */
function ProviderMark({
  provider,
  model,
  className,
}: {
  provider?: ModelPickerProvider
  model: ModelPickerModel
  className?: string
}) {
  const renderMark = model.renderMark ?? provider?.renderMark
  if (!renderMark) {
    return (
      <span className={cx(styles.letter, className)} aria-hidden="true">
        {model.name.slice(0, 1)}
      </span>
    )
  }
  return <span className={className}>{renderMark("size-full")}</span>
}

/** Arc 触发胶囊正文：图标交叉淡入淡出，文本宽度按 spring 平滑形变。 */
function TriggerLabel({
  model,
  provider,
  effortShort,
  reduced,
}: {
  model: ModelPickerModel
  provider?: ModelPickerProvider
  effortShort?: string
  reduced: boolean
}) {
  const measureRef = useRef<HTMLSpanElement>(null)
  const measuredKey = useRef<string | null>(null)
  const [size, setSize] = useState<{
    width: number | "auto"
    animate: boolean
  }>({ width: "auto", animate: false })
  const key = `${model.id}|${effortShort ?? ""}`

  useLayoutEffect(() => {
    const node = measureRef.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const current = node.dataset.key ?? ""
      const animate =
        measuredKey.current !== null && measuredKey.current !== current
      measuredKey.current = current
      setSize({
        width: Math.ceil(
          entry.borderBoxSize?.[0]?.inlineSize ?? node.offsetWidth
        ),
        animate,
      })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const renderText = (hidden?: boolean) => (
    <>
      <span className={styles.triggerName}>{model.name}</span>
      {effortShort && (
        <span
          className={styles.triggerEffort}
          aria-hidden={hidden || undefined}
        >
          {effortShort}
        </span>
      )}
    </>
  )

  return (
    <>
      <span className={styles.triggerMark} aria-hidden="true">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={model.id}
            className={styles.triggerMarkLayer}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    transition: { duration: duration.instant, ease: standard },
                  }
            }
            transition={
              reduced
                ? { duration: 0 }
                : { duration: duration.fast, ease: standard }
            }
          >
            <ProviderMark
              provider={provider}
              model={model}
              className="size-4"
            />
          </motion.span>
        </AnimatePresence>
      </span>
      <motion.span
        className={styles.triggerText}
        initial={false}
        animate={{ width: size.width }}
        transition={size.animate && !reduced ? settle : { duration: 0 }}
      >
        <span
          ref={measureRef}
          data-key={key}
          className={cx(styles.triggerInner, styles.measure)}
          aria-hidden="true"
        >
          {renderText(true)}
        </span>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={key}
            className={styles.triggerInner}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0 } }
                : {
                    opacity: 0,
                    transition: { duration: duration.instant, ease: standard },
                  }
            }
            transition={
              reduced
                ? { duration: 0 }
                : { duration: duration.fast, ease: standard }
            }
          >
            {renderText()}
          </motion.span>
        </AnimatePresence>
      </motion.span>
    </>
  )
}

/** 单滑块列表高亮：指针移动时弹簧滑动，键盘导航时即时贴合。 */
function useGlide(reduced: boolean, resetKey?: string) {
  const [box, setBox] = useState<{
    top: number
    height: number
    glide: boolean
  } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const pointerRef = useRef(false)
  const timerRef = useRef(0)

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  const [shownKey, setShownKey] = useState(resetKey)
  if (shownKey !== resetKey) {
    setShownKey(resetKey)
    setBox(null)
  }

  const moveToTarget = (target: EventTarget | null, glide: boolean) => {
    const item =
      target instanceof HTMLElement
        ? target.closest<HTMLElement>('[role^="menuitem"]')
        : null
    if (item && item.offsetParent !== containerRef.current) return
    window.clearTimeout(timerRef.current)
    if (!item) {
      timerRef.current = window.setTimeout(
        () => setBox(null),
        pointerRef.current ? 70 : 0
      )
      return
    }
    setBox((current) => ({
      top: item.offsetTop,
      height: item.offsetHeight,
      glide: glide && current !== null,
    }))
  }

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    moveToTarget(event.target, pointerRef.current)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    pointerRef.current = true
    moveToTarget(event.target, true)
  }

  const onPointerLeave = () => {
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setBox(null), 70)
  }

  const highlight = (
    <motion.span
      className={styles.highlight}
      aria-hidden="true"
      initial={false}
      animate={
        box ? { y: box.top, height: box.height, opacity: 1 } : { opacity: 0 }
      }
      transition={{
        default: box?.glide && !reduced ? settle : { duration: 0 },
        opacity: { duration: reduced ? 0 : duration.instant },
      }}
    />
  )

  const handlers = {
    onFocus,
    onPointerMove,
    onPointerLeave,
    onKeyDownCapture: () => {
      pointerRef.current = false
    },
  }

  return { containerRef, highlight, handlers }
}

/** 菜单高度随分页切换平滑弹簧过渡。 */
function AutoHeight({
  children,
  reduced,
}: {
  children: ReactNode
  reduced: boolean
}) {
  const innerRef = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | "auto">("auto")

  useLayoutEffect(() => {
    const node = innerRef.current
    if (!node) return
    const observer = new ResizeObserver(() => setHeight(node.offsetHeight))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <motion.div
      className={styles.autoHeight}
      initial={false}
      animate={{ height }}
      transition={reduced ? { duration: 0 } : spring.smooth}
    >
      <div ref={innerRef}>{children}</div>
    </motion.div>
  )
}

function MenuSurface({
  children,
  reduced,
  page,
  listId,
  onKeyDown,
}: {
  children: ReactNode
  reduced: boolean
  page: string
  listId: string
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
}) {
  const { containerRef, highlight, handlers } = useGlide(reduced, page)
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner
        className={styles.positioner}
        side="top"
        align="end"
        sideOffset={8}
        collisionPadding={12}
      >
        <BaseMenu.Popup
          className={styles.menu}
          onKeyDown={onKeyDown}
          {...handlers}
        >
          <AutoHeight reduced={reduced}>
            <div
              ref={containerRef}
              id={listId}
              className={styles.list}
              data-page={page}
            >
              {highlight}
              {children}
            </div>
          </AutoHeight>
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  )
}

function SubSurface({
  children,
  header,
  reduced,
  className,
  label,
}: {
  children: ReactNode
  header?: ReactNode
  reduced: boolean
  className?: string
  label: string
}) {
  const { containerRef, highlight, handlers } = useGlide(reduced)
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner
        className={styles.positioner}
        side="right"
        align="start"
        sideOffset={8}
        alignOffset={-7}
        collisionPadding={12}
      >
        <BaseMenu.Popup
          className={cx(styles.menu, className)}
          aria-label={label}
          {...handlers}
        >
          {header}
          <div ref={containerRef} className={styles.list}>
            {highlight}
            {children}
          </div>
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  )
}

const NARROW_QUERY = "(max-width: 640px)"

function useNarrow() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(NARROW_QUERY)
      query.addEventListener("change", notify)
      return () => query.removeEventListener("change", notify)
    },
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false
  )
}

/** 展示常用模型、推理强度和完整模型列表，窄屏使用菜单内分页。 */
export function ModelPicker<TEffort extends string = string>({
  models,
  providers,
  featuredIds,
  value,
  onValueChange,
  effort,
  effortOptions,
  onEffortChange,
  className,
}: ModelPickerProps<TEffort>) {
  const reduced = Boolean(useReducedMotion())
  const narrow = useNarrow()
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<Page>("main")
  const [paged, setPaged] = useState(false)
  const [search, setSearch] = useState("")
  const previousPage = useRef<Page>("main")

  const providerById = useMemo(
    () => new Map(providers.map((provider) => [provider.id, provider])),
    [providers]
  )

  const resolvedFeaturedIds = useMemo(
    () => featuredIds ?? models.slice(0, 4).map((item) => item.id),
    [featuredIds, models]
  )

  const selected = models.find((item) => item.id === value) ?? models[0]

  const changeOpen = (next: boolean) => {
    if (next) {
      setPage("main")
      setPaged(false)
      setSearch("")
      previousPage.current = "main"
    }
    setOpen(next)
  }

  useEffect(() => {
    if (!open || page === previousPage.current) return
    const from = previousPage.current
    previousPage.current = page
    const frame = requestAnimationFrame(() => {
      const list = document.getElementById(listId)
      const target =
        page === "main"
          ? list?.querySelector<HTMLElement>(`[data-row="${from}"]`)
          : (list?.querySelector<HTMLElement>(
              '[role="menuitemradio"][data-checked]'
            ) ?? list?.querySelector<HTMLElement>('[role="menuitemradio"]'))
      target?.focus({ preventScroll: false })
      target?.scrollIntoView({ block: "nearest" })
    })
    return () => cancelAnimationFrame(frame)
  }, [page, open, listId])

  if (!selected) return null

  const currentProvider = providerById.get(selected.providerId)
  const currentEffort = effortOptions?.find((item) => item.value === effort)

  const featured = resolvedFeaturedIds
    .map((id) => models.find((model) => model.id === id))
    .filter((model): model is ModelPickerModel => Boolean(model))
  const featuredSet = new Set(featured.map((model) => model.id))
  const inMore = !featuredSet.has(selected.id)

  const query = search.trim().toLocaleLowerCase()
  const allProviderGroups = [
    ...providers
      .map((provider) => ({
        provider,
        models: models.filter((model) => {
          if (model.providerId !== provider.id) return false
          if (!query) return true
          return (
            model.name.toLocaleLowerCase().includes(query) ||
            model.id.toLocaleLowerCase().includes(query) ||
            provider.name.toLocaleLowerCase().includes(query) ||
            (model.tag?.toLocaleLowerCase().includes(query) ?? false)
          )
        }),
      }))
      .filter((group) => group.models.length > 0),
    ...(() => {
      const rest = models.filter((model) => {
        if (providerById.has(model.providerId)) return false
        if (!query) return true
        return (
          model.name.toLocaleLowerCase().includes(query) ||
          model.id.toLocaleLowerCase().includes(query)
        )
      })
      return rest.length ? [{ provider: undefined, models: rest }] : []
    })(),
  ]
  const hasMore = models.length > featured.length || providers.length > 1

  const goTo = (next: Page) => () => {
    setPaged(true)
    setPage(next)
  }

  const backHeader = (title: string) => (
    <>
      <BaseMenu.Item
        className={cx(styles.row, styles.back)}
        closeOnClick={false}
        onClick={goTo("main")}
      >
        <ChevronLeftIcon className={styles.rowIcon} aria-hidden="true" />
        <span className={styles.rowLabel}>{title}</span>
      </BaseMenu.Item>
      <BaseMenu.Separator className={styles.separator} />
    </>
  )

  const effortGroup =
    effortOptions && effortOptions.length > 0 && onEffortChange ? (
      <BaseMenu.RadioGroup
        value={effort}
        onValueChange={(next) => {
          if (typeof next === "string") onEffortChange(next as TEffort)
        }}
      >
        {effortOptions.map((option) => (
          <BaseMenu.RadioItem
            key={option.value}
            value={option.value}
            className={cx(styles.item, styles.effortItem)}
          >
            <span className={styles.itemText}>
              <span className={styles.itemName}>
                {option.label}
                {option.isDefault && (
                  <span className={styles.defaultBadge}>默认</span>
                )}
              </span>
              <span className={styles.itemBlurb}>{option.description}</span>
            </span>
            <BaseMenu.RadioItemIndicator className={styles.check}>
              <CheckIcon aria-hidden="true" />
            </BaseMenu.RadioItemIndicator>
          </BaseMenu.RadioItem>
        ))}
      </BaseMenu.RadioGroup>
    ) : null

  const searchHeader = (
    <div className={styles.searchWrap}>
      <SearchIcon className={styles.searchIcon} aria-hidden="true" />
      <input
        type="text"
        value={search}
        className={styles.searchInput}
        placeholder="搜索模型或供应商…"
        aria-label="搜索模型或供应商"
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") event.stopPropagation()
        }}
      />
    </div>
  )

  const moreGroup =
    allProviderGroups.length > 0 ? (
      <BaseMenu.RadioGroup
        value={selected.id}
        onValueChange={(next) => {
          if (typeof next === "string" && next) onValueChange(next)
        }}
      >
        {allProviderGroups.map((group) => (
          <BaseMenu.Group key={group.provider?.id ?? "other"}>
            <BaseMenu.GroupLabel className={styles.groupLabel}>
              {group.provider?.name ?? "其他"}
            </BaseMenu.GroupLabel>
            {group.models.map((model) => (
              <BaseMenu.RadioItem
                key={model.id}
                value={model.id}
                className={cx(styles.item, styles.compact)}
              >
                <ProviderMark
                  provider={group.provider}
                  model={model}
                  className={styles.compactMark}
                />
                <span className={styles.compactName}>{model.name}</span>
                {model.tag && <span className={styles.tag}>{model.tag}</span>}
                <BaseMenu.RadioItemIndicator className={styles.check}>
                  <CheckIcon aria-hidden="true" />
                </BaseMenu.RadioItemIndicator>
              </BaseMenu.RadioItem>
            ))}
          </BaseMenu.Group>
        ))}
      </BaseMenu.RadioGroup>
    ) : (
      <div className={styles.emptySearch}>未找到匹配的模型</div>
    )

  const effortRow = currentEffort ? (
    <>
      <GaugeIcon className={styles.rowIcon} aria-hidden="true" />
      <span className={styles.rowLabel}>推理强度</span>
      <span className={styles.rowValue}>{currentEffort.shortLabel}</span>
      <ChevronRightIcon className={styles.rowChevron} aria-hidden="true" />
    </>
  ) : null

  const moreRow = (
    <>
      <LayersIcon className={styles.rowIcon} aria-hidden="true" />
      <span className={styles.rowLabel}>更多模型</span>
      {inMore && <span className={styles.rowValue}>{selected.name}</span>}
      <ChevronRightIcon className={styles.rowChevron} aria-hidden="true" />
    </>
  )

  const mainPage = (
    <>
      <BaseMenu.RadioGroup
        value={selected.id}
        onValueChange={(next) => {
          if (typeof next === "string" && next) onValueChange(next)
        }}
      >
        {featured.map((model) => {
          const modelProvider = providerById.get(model.providerId)
          const hasBlurb = Boolean(model.blurb?.trim())
          return (
            <BaseMenu.RadioItem
              key={model.id}
              value={model.id}
              className={cx(styles.item, !hasBlurb && styles.compact)}
            >
              <ProviderMark
                provider={modelProvider}
                model={model}
                className={hasBlurb ? styles.itemMark : styles.compactMark}
              />
              {hasBlurb ? (
                <span className={styles.itemText}>
                  <span className={styles.itemName}>
                    {model.name}
                    {model.tag && (
                      <span className={styles.tag}>{model.tag}</span>
                    )}
                  </span>
                  <span className={styles.itemBlurb}>{model.blurb}</span>
                </span>
              ) : (
                <>
                  <span className={styles.compactName}>{model.name}</span>
                  {model.tag && <span className={styles.tag}>{model.tag}</span>}
                </>
              )}
              <BaseMenu.RadioItemIndicator className={styles.check}>
                <CheckIcon aria-hidden="true" />
              </BaseMenu.RadioItemIndicator>
            </BaseMenu.RadioItem>
          )
        })}
      </BaseMenu.RadioGroup>

      {(effortGroup || hasMore) && (
        <BaseMenu.Separator className={styles.separator} />
      )}

      {effortGroup &&
        (narrow ? (
          <BaseMenu.Item
            className={styles.row}
            data-row="effort"
            closeOnClick={false}
            onClick={goTo("effort")}
          >
            {effortRow}
          </BaseMenu.Item>
        ) : (
          <BaseMenu.SubmenuRoot>
            <BaseMenu.SubmenuTrigger className={styles.row}>
              {effortRow}
            </BaseMenu.SubmenuTrigger>
            <SubSurface
              reduced={reduced}
              label="推理强度"
              className={styles.effortMenu}
            >
              {effortGroup}
            </SubSurface>
          </BaseMenu.SubmenuRoot>
        ))}

      {hasMore &&
        (narrow ? (
          <BaseMenu.Item
            className={styles.row}
            data-row="more"
            closeOnClick={false}
            onClick={goTo("more")}
          >
            {moreRow}
          </BaseMenu.Item>
        ) : (
          <BaseMenu.SubmenuRoot>
            <BaseMenu.SubmenuTrigger className={styles.row}>
              {moreRow}
            </BaseMenu.SubmenuTrigger>
            <SubSurface
              reduced={reduced}
              header={searchHeader}
              label="更多模型"
              className={styles.moreMenu}
            >
              {moreGroup}
            </SubSurface>
          </BaseMenu.SubmenuRoot>
        ))}
    </>
  )

  const shown: Page = narrow ? page : "main"
  const body =
    shown === "effort" && effortGroup ? (
      <>
        {backHeader("推理强度")}
        {effortGroup}
      </>
    ) : shown === "more" ? (
      <>
        {backHeader("更多模型")}
        {searchHeader}
        {moreGroup}
      </>
    ) : (
      mainPage
    )

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!narrow) return
    if (shown !== "main" && event.key === "ArrowLeft") {
      event.preventDefault()
      setPaged(true)
      setPage("main")
      return
    }
    const row = (event.target as HTMLElement).dataset?.row as Page | undefined
    if (shown === "main" && event.key === "ArrowRight" && row) {
      event.preventDefault()
      setPaged(true)
      setPage(row)
    }
  }

  return (
    <div className={cx(styles.root, className)}>
      <BaseMenu.Root open={open} onOpenChange={changeOpen}>
        <BaseMenu.Trigger
          className={styles.trigger}
          aria-label={`模型：${selected.name}${currentEffort ? `，推理强度：${currentEffort.label}` : ""}`}
        >
          <TriggerLabel
            model={selected}
            provider={currentProvider}
            effortShort={currentEffort?.shortLabel}
            reduced={reduced}
          />
          <ChevronDownIcon className={styles.chevron} aria-hidden="true" />
        </BaseMenu.Trigger>

        <MenuSurface
          reduced={reduced}
          page={shown}
          listId={listId}
          onKeyDown={onMenuKeyDown}
        >
          <motion.div
            key={shown}
            className={styles.page}
            initial={
              reduced || !paged
                ? false
                : { opacity: 0, x: shown === "main" ? -12 : 12 }
            }
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: duration.fast, ease: standard }}
          >
            {body}
          </motion.div>
        </MenuSurface>
      </BaseMenu.Root>
    </div>
  )
}
