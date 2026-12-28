"use client"

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react"

/*
 * Integration Beam – an animated product scene, in a single self-contained file.
 * Your product sits in the middle, tools on each side, joined by curved beams. In sync cycles,
 * soft light pulses travel from the tools on the left into the product and on out to the tools on the
 * right; every arrival makes the target glow. Hover a tool to bring its beam forward, click it to
 * pause it. The beams are measured from the real tile positions, so the scene reflows with its
 * container – on narrow widths the tools stack above and below and the curves morph into place.
 */

export type BeamToolState = "healthy" | "degraded" | "down" | "paused"

export type BeamTool = {
  /** Shown in the tooltip and read to screen readers, e.g. "Slack" */
  name: string
  /** Optional concise metric shown beside the name in the tooltip, e.g. "96.7%" */
  detail?: string
  /** Connection health state affecting line and pulse styling */
  state?: BeamToolState
  /** Logo, drawn into a 28 × 28 box (an <svg> fills the box) */
  logo: ReactNode
}

export type BeamCenter = {
  /** Your product's name, used in the accessible description */
  name: string
  /** Your mark, drawn into a 36 × 36 box on the dark tile – a neutral flower when left out */
  logo?: ReactNode
}

export type IntegrationBeamProps = {
  /** Tools that send data in (left, or above on narrow widths) – three look best */
  left?: BeamTool[]
  /** Tools that receive data (right, or below on narrow widths) – three look best */
  right?: BeamTool[]
  /** The product in the middle */
  center?: BeamCenter
  className?: string
  /** Accessible description of the scene */
  label?: string
  /** Optional custom status text formatter for the center chip */
  formatStatus?: (state: {
    connected: number
    total: number
    syncing: boolean
  }) => string
  /** Optional callback when the hovered/keyboard-focused tool changes */
  onFocusChange?: (index: number | null) => void
  /** Optional callback when a tool is clicked (disables built-in local pause toggle) */
  onSelect?: (index: number) => void
  /** Bidirectional mode: hub sends pulses out to all tools, then tools respond back to the hub */
  bidirectional?: boolean
  /** Hide the floating status chip below the center hub */
  hideChip?: boolean
}

/* Choreography, in ms */
const TRAVEL = 1500 // one pulse, end to end
const STAGGER = 280 // between the pulses of one wave
const REST = 1500 // quiet time between two sync cycles
const MORPH = 460 // tiles and curves gliding to a new layout
const FLASH = 1400 // tooltip shown after a tap
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)"

/** Easing of the morph – the same curve as EASE (it's easeOutQuint), so curves and tiles move together */
const easeOut = (t: number) => 1 - (1 - t) ** 5
/** Pulses glide in and out softly instead of shooting off */
const easeInOut = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2

// useLayoutEffect measures before the first paint; on the server it simply never runs
const useIsoLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect

type Point = { x: number; y: number }
/** A cubic curve as 8 numbers: start, two control points, end – one shape, so any two can be blended */
type Curve = number[]

/** 中心辐射式光束拓扑组件：同步周期光脉冲、抵达发光环、悬停聚焦与点击暂停。 */
export function IntegrationBeam({
  left = DEFAULT_LEFT,
  right = DEFAULT_RIGHT,
  center = DEFAULT_CENTER,
  className,
  label,
  formatStatus,
  onFocusChange,
  onSelect,
  bidirectional = false,
  hideChip = false,
}: IntegrationBeamProps) {
  // No tools on either side: the defaults rather than a lone center tile
  if (!left.length && !right.length) {
    left = DEFAULT_LEFT
    right = DEFAULT_RIGHT
  }
  const uid = "ui-ibm" + useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const tools = [...left, ...right]
  const n = tools.length
  const nLeft = left.length

  const [off, setOff] = useState<ReadonlySet<number>>(() => new Set())
  const [focus, setFocus] = useState<number | null>(null)
  const [flash, setFlash] = useState<number | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [announce, setAnnounce] = useState("")

  const rootRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const centerRef = useRef<HTMLDivElement>(null)
  const centerRingRef = useRef<HTMLSpanElement>(null)
  const chipRef = useRef<HTMLSpanElement>(null)
  const chipInnerRef = useRef<HTMLSpanElement>(null)
  const toolRefs = useRef<(HTMLButtonElement | null)[]>([])
  const ringRefs = useRef<(HTMLSpanElement | null)[]>([])
  const lineRefs = useRef<(SVGPathElement | null)[]>([])
  const pulseRefs = useRef<(SVGGElement | null)[]>([])
  const gradRefs = useRef<(SVGLinearGradientElement | null)[]>([])
  const flashTimer = useRef(0)
  // The animation loop reads paused and down tools without restarting
  const inactiveRef = useRef<ReadonlySet<number>>(new Set())
  const inactive = new Set<number>(off)
  tools.forEach((t, i) => {
    if (t.state === "down" || t.state === "paused") inactive.add(i)
  })
  inactiveRef.current = inactive

  const connected = n - inactive.size
  const status = formatStatus
    ? formatStatus({ connected, total: n, syncing })
    : connected === 0
      ? "All paused"
      : syncing
        ? "Syncing…"
        : `${connected}\u00A0connected`

  /* ---------- Beams: measure, morph, pulses ---------- */
  useIsoLayoutEffect(() => {
    const root = rootRef.current
    const scene = sceneRef.current
    const svg = svgRef.current
    const hub = centerRef.current
    if (!root || !scene || !svg || !hub) return
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    let shown: Curve[] = []
    let from: Curve[] = []
    let to: Curve[] = []
    let morphStart = 0
    let lastPos: Point[] | null = null
    let lastStack: boolean | null = null
    const lengths: number[] = []

    // Tiles are positioned, the scene and groups are not – so offsets are relative to the root and ignore transforms
    const centerOf = (el: HTMLElement): Point => ({
      x: el.offsetLeft + el.offsetWidth / 2,
      y: el.offsetTop + el.offsetHeight / 2,
    })

    // Horizontal tangents side by side, vertical ones when stacked: the S-curve leaves and enters each tile straight
    const curve = (a: Point, b: Point, stack: boolean): Curve => {
      if (stack) {
        const my = (a.y + b.y) / 2
        return [a.x, a.y, a.x, my, b.x, my, b.x, b.y]
      }
      const mx = (a.x + b.x) / 2
      return [a.x, a.y, mx, a.y, mx, b.y, b.x, b.y]
    }

    const draw = (curves: Curve[]) => {
      shown = curves
      curves.forEach((c, i) => {
        const d = `M${c[0]} ${c[1]}C${c[2]} ${c[3]} ${c[4]} ${c[5]} ${c[6]} ${c[7]}`
        const line = lineRefs.current[i]
        if (!line) return
        line.setAttribute("d", d)
        pulseRefs.current[i]
          ?.querySelectorAll("path")
          .forEach((p) => p.setAttribute("d", d))
        lengths[i] = line.getTotalLength()
      })
    }

    const measure = () => {
      svg.setAttribute("viewBox", `0 0 ${root.clientWidth} ${root.clientHeight}`)
      const stack =
        getComputedStyle(scene).getPropertyValue("--ui-ibm-stack").trim() ===
        "1"
      const els = [...toolRefs.current.slice(0, n), hub]
      if (els.some((el) => !el)) return
      const pos = els.map((el) => centerOf(el!))
      const c = pos[n]
      // Bidirectional: every path starts at the hub so outbound (hub → app) and inbound (app → hub) share one curve
      // One-way: left tools send into the centre, the centre sends out to the right
      const target = pos
        .slice(0, n)
        .map((p, i) =>
          bidirectional
            ? curve(c, p, stack)
            : i < nLeft
              ? curve(p, c, stack)
              : curve(c, p, stack)
        )

      if (lastPos && lastStack !== null && stack !== lastStack && !reduce) {
        // The layout flipped: tiles glide from their old spots (FLIP), the curves blend along with them
        els.forEach((el, i) => {
          const dx = lastPos![i].x - pos[i].x
          const dy = lastPos![i].y - pos[i].y
          if (dx || dy)
            el!.animate(
              [
                { transform: `translate(${dx}px, ${dy}px)` },
                { transform: "none" },
              ],
              { duration: MORPH, easing: EASE }
            )
        })
        from = shown.length === n ? shown : target
        to = target
        morphStart = performance.now()
        kick()
      } else if (morphStart) {
        // Resizing while a morph runs: keep gliding, just towards the new spots
        to = target
      } else {
        draw(target)
      }
      lastPos = pos
      lastStack = stack
    }

    /* Pulses: one per beam at a time, started from a schedule that's rebuilt every sync cycle */
    const pulseStart: (number | null)[] = Array(n).fill(null)
    const pulseDir: (1 | -1)[] = Array(n).fill(1)
    let queue: { beam: number; dir: 1 | -1; at: number }[] = []
    let nextCycle = 0
    let syncFrom = 0
    let syncTo = 0
    let wasSyncing = false
    let visible = false
    let raf = 0

    const hide = (i: number) => {
      pulseStart[i] = null
      const g = pulseRefs.current[i]
      if (g) g.style.opacity = "0"
    }

    const ring = (el: HTMLElement | null | undefined) =>
      el?.animate(
        [
          { opacity: 0, transform: "scale(0.96)" },
          { opacity: 1, transform: "scale(1)", offset: 0.3 },
          { opacity: 0, transform: "scale(1.14)" },
        ],
        { duration: 760, easing: "ease-out" }
      )

    const planCycle = (now: number) => {
      if (bidirectional) {
        const active = Array.from({ length: n }, (_, i) => i).filter(
          (i) => !inactiveRef.current.has(i)
        )
        if (!active.length) {
          nextCycle = now + REST
          return
        }
        const t0 = now
        const tBack = t0 + TRAVEL
        queue = [
          ...active.map((beam, k) => ({
            beam,
            dir: 1 as const,
            at: t0 + k * STAGGER,
          })),
          ...active.map((beam, k) => ({
            beam,
            dir: -1 as const,
            at: tBack + k * STAGGER,
          })),
        ]
        const end = Math.max(...queue.map((q) => q.at)) + TRAVEL
        syncFrom = t0
        syncTo = end
        nextCycle = end + REST
        return
      }
      const ins = Array.from({ length: nLeft }, (_, i) => i).filter(
        (i) => !inactiveRef.current.has(i)
      )
      const outs = Array.from({ length: n - nLeft }, (_, i) => nLeft + i).filter(
        (i) => !inactiveRef.current.has(i)
      )
      if (!ins.length && !outs.length) {
        nextCycle = now + REST
        return
      }
      const t0 = now
      // The outgoing wave leaves as the first incoming pulse lands
      const tOut = ins.length ? t0 + TRAVEL : t0
      queue = [
        ...ins.map((beam, k) => ({
          beam,
          dir: 1 as const,
          at: t0 + k * STAGGER,
        })),
        ...outs.map((beam, k) => ({
          beam,
          dir: 1 as const,
          at: tOut + k * STAGGER,
        })),
      ]
      const end = Math.max(...queue.map((q) => q.at)) + TRAVEL
      syncFrom = ins.length ? tOut : t0
      syncTo = end
      nextCycle = end + REST
    }

    const paint = (i: number, t: number, dir: 1 | -1) => {
      const line = lineRefs.current[i]
      const g = pulseRefs.current[i]
      const grad = gradRefs.current[i]
      if (!line || !g || !grad) return
      const L = lengths[i] || 0
      const seg = Math.min(84, L * 0.42)
      const u = easeInOut(t)
      let tailPos: number
      let headPos: number
      let dashOffset: number
      if (dir === 1) {
        headPos = u * (L + seg)
        tailPos = headPos - seg
        dashOffset = seg - headPos
      } else {
        headPos = L - u * (L + seg)
        tailPos = headPos + seg
        dashOffset = -headPos
      }
      // One dash, `seg` long, ending at the head
      g.querySelectorAll("path").forEach((p) => {
        p.style.strokeDasharray = `${seg} ${L + seg}`
        p.style.strokeDashoffset = `${dashOffset}`
      })
      // The gradient runs from tail (clear) to head (bright) along the dash
      const a = line.getPointAtLength(Math.max(0, Math.min(L, tailPos)))
      const b = line.getPointAtLength(Math.max(0, Math.min(L, headPos)))
      grad.setAttribute("x1", `${a.x}`)
      grad.setAttribute("y1", `${a.y}`)
      grad.setAttribute(
        "x2",
        `${b.x + (b.x === a.x && b.y === a.y ? 0.01 : 0)}`
      )
      grad.setAttribute("y2", `${b.y}`)
      g.style.opacity = "1"
    }

    const frame = (now: number) => {
      raf = 0
      if (morphStart) {
        const t = Math.min(1, (now - morphStart) / MORPH)
        const e = easeOut(t)
        draw(
          to.map((c, i) =>
            c.map((v, k) => (from[i]?.[k] ?? v) + (v - (from[i]?.[k] ?? v)) * e)
          )
        )
        if (t >= 1) morphStart = 0
      }
      if (visible && !reduce) {
        if (now >= nextCycle) planCycle(now)
        queue = queue.filter((q) => {
          if (q.at > now) return true
          if (!inactiveRef.current.has(q.beam) && pulseStart[q.beam] === null) {
            pulseStart[q.beam] = q.at
            pulseDir[q.beam] = q.dir
          }
          return false
        })
        for (let i = 0; i < n; i++) {
          const start = pulseStart[i]
          if (start === null) continue
          // Paused or down mid-flight: the pulse fades out where it is
          if (inactiveRef.current.has(i)) {
            hide(i)
            continue
          }
          const dir = pulseDir[i]
          const t = (now - start) / TRAVEL
          if (t >= 1) {
            hide(i)
            const targetRing = bidirectional
              ? dir === 1
                ? ringRefs.current[i]
                : centerRingRef.current
              : i < nLeft
                ? centerRingRef.current
                : ringRefs.current[i]
            ring(targetRing)
            continue
          }
          paint(i, t, dir)
        }
        const isSyncing = now >= syncFrom && now < syncTo
        if (isSyncing !== wasSyncing) {
          wasSyncing = isSyncing
          setSyncing(isSyncing)
        }
      }
      if (morphStart || (visible && !reduce)) raf = requestAnimationFrame(frame)
    }
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }

    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)

    // Runs only while the scene is on screen
    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([e]) => {
            visible = e.isIntersecting
            if (visible) {
              nextCycle = performance.now() + 400
              kick()
            } else {
              queue = []
              for (let i = 0; i < n; i++) hide(i)
              syncTo = 0
              if (wasSyncing) setSyncing((wasSyncing = false))
            }
          })
    io?.observe(root)

    return () => {
      ro.disconnect()
      io?.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [n, nLeft, bidirectional])

  /* The status chip glides to the width of its new text */
  useIsoLayoutEffect(() => {
    const chip = chipRef.current
    const inner = chipInnerRef.current
    if (chip && inner) chip.style.width = `${inner.offsetWidth}px`
  }, [status])

  useEffect(() => () => window.clearTimeout(flashTimer.current), [])

  /** 同步更新当前聚焦节点索引并通知外部面板。 */
  const updateFocus = (next: number | null) => {
    setFocus(next)
    onFocusChange?.(next)
  }

  const handleClick = (i: number) => {
    if (onSelect) {
      onSelect(i)
      setFlash(i)
      window.clearTimeout(flashTimer.current)
      flashTimer.current = window.setTimeout(() => setFlash(null), FLASH)
      return
    }
    const pausing = !off.has(i)
    const next = new Set(off)
    if (pausing) next.add(i)
    else next.delete(i)
    setOff(next)
    setAnnounce(
      `${tools[i].name} ${pausing ? "paused" : "connected"}. ${n - next.size} of ${n} connected.`
    )
    onFocusChange?.(i)
    // On touch there's no hover: show the tooltip for a moment so the tap says what it did
    setFlash(i)
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), FLASH)
  }

  const onEnter = (i: number) => (e: PointerEvent) => {
    if (e.pointerType === "mouse") updateFocus(i)
  }
  const onFocus = (i: number) => (e: FocusEvent<HTMLButtonElement>) => {
    if (e.currentTarget.matches(":focus-visible")) updateFocus(i)
  }

  const tile = (t: BeamTool, i: number) => {
    const state = off.has(i) ? "paused" : (t.state ?? "healthy")
    const isOff = state === "paused"
    const isDown = state === "down"
    const isDegraded = state === "degraded"
    return (
      <button
        key={i}
        ref={(el) => {
          toolRefs.current[i] = el
        }}
        type="button"
        className="ui-ibm__tool"
        aria-pressed={onSelect ? undefined : !isOff}
        aria-label={`${t.name}${t.detail ? ` ${t.detail}` : ""}, ${isDown ? "down" : isOff ? "stopped" : "connected"}`}
        data-off={isOff || undefined}
        data-state={state}
        data-tip={focus === i || flash === i || undefined}
        onClick={() => handleClick(i)}
        onPointerEnter={onEnter(i)}
        onPointerLeave={() => updateFocus(null)}
        onFocus={onFocus(i)}
        onBlur={() => updateFocus(null)}
      >
        <span
          className="ui-ibm__ring"
          ref={(el) => {
            ringRefs.current[i] = el
          }}
        />
        <span className="ui-ibm__logo" aria-hidden="true">
          {t.logo}
        </span>
        <span className="ui-ibm__tip" aria-hidden="true">
          {t.name}
          {t.detail && <span className="ui-ibm__tip-state"> · {t.detail}</span>}
          {isDown && <span className="ui-ibm__tip-state"> · 不可用</span>}
          {isDegraded && <span className="ui-ibm__tip-state"> · 待确认</span>}
          {isOff && (
            <span className="ui-ibm__tip-state">
              {" "}
              · {onSelect ? "已停用" : "已暂停"}
            </span>
          )}
        </span>
      </button>
    )
  }

  return (
    <div
      ref={rootRef}
      className={["ui-ibm", className].filter(Boolean).join(" ")}
      role="group"
      aria-label={
        label ??
        `${center.name} connected to ${tools.map((t) => t.name).join(", ")}`
      }
      data-focus={focus !== null || undefined}
    >
      {/* React 19 hoists this into <head> once, no matter how many instances render */}
      <style href="ui-integration-beam" precedence="default">
        {css}
      </style>

      <svg ref={svgRef} className="ui-ibm__beams" aria-hidden="true">
        <defs>
          {/* User-space region: a straight, flat beam has a zero-height box and would lose its glow otherwise */}
          <filter
            id={`${uid}-blur`}
            filterUnits="userSpaceOnUse"
            x="-100"
            y="-100"
            width="10000"
            height="10000"
          >
            <feGaussianBlur stdDeviation="3" />
          </filter>
          {tools.map((_, i) => (
            <linearGradient
              key={i}
              id={`${uid}-g${i}`}
              gradientUnits="userSpaceOnUse"
              ref={(el) => {
                gradRefs.current[i] = el
              }}
            >
              <stop offset="0" className="ui-ibm__stop-tail" />
              <stop offset="0.6" className="ui-ibm__stop-mid" />
              <stop offset="1" className="ui-ibm__stop-head" />
            </linearGradient>
          ))}
        </defs>
        {tools.map((t, i) => {
          const state = off.has(i) ? "paused" : (t.state ?? "healthy")
          return (
            <path
              key={i}
              className="ui-ibm__line"
              data-off={state === "paused" || undefined}
              data-state={state}
              data-focus={focus === i || undefined}
              ref={(el) => {
                lineRefs.current[i] = el
              }}
            />
          )
        })}
        {tools.map((t, i) => {
          const state = off.has(i) ? "paused" : (t.state ?? "healthy")
          return (
            <g
              key={i}
              className="ui-ibm__pulse"
              data-state={state}
              data-focus={focus === i || undefined}
              ref={(el) => {
                pulseRefs.current[i] = el
              }}
            >
              <path
                className="ui-ibm__glow"
                stroke={`url(#${uid}-g${i})`}
                filter={`url(#${uid}-blur)`}
              />
              <path className="ui-ibm__core" stroke={`url(#${uid}-g${i})`} />
            </g>
          )
        })}
      </svg>

      <div ref={sceneRef} className="ui-ibm__scene">
        <div className="ui-ibm__group ui-ibm__group--in">
          {left.map((t, i) => tile(t, i))}
        </div>

        <div
          ref={centerRef}
          className="ui-ibm__center"
          data-syncing={(syncing && connected > 0) || undefined}
        >
          <span
            className="ui-ibm__ring ui-ibm__ring--center"
            ref={centerRingRef}
          />
          <span className="ui-ibm__mark" aria-hidden="true">
            {center.logo ?? <ProductMark />}
          </span>
          {!hideChip && (
            <span ref={chipRef} className="ui-ibm__chip">
              <span ref={chipInnerRef} className="ui-ibm__chip-inner">
                <span
                  className="ui-ibm__dot"
                  data-idle={connected === 0 || undefined}
                />
                <span className="ui-ibm__status" key={status}>
                  {status}
                </span>
              </span>
            </span>
          )}
        </div>

        <div className="ui-ibm__group ui-ibm__group--out">
          {right.map((t, i) => tile(t, nLeft + i))}
        </div>
      </div>

      <span className="ui-ibm__sr" aria-live="polite">
        {announce}
      </span>
    </div>
  )
}

/* A neutral four-petal flower, with fainter diagonal petals */
function ProductMark() {
  const petal = "M24 24C17.6 19.6 16.4 9.4 24 3.5C31.6 9.4 30.4 19.6 24 24Z"
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <g opacity="0.36">
        {[45, 135, 225, 315].map((r) => (
          <path key={r} d={petal} transform={`rotate(${r} 24 24)`} />
        ))}
      </g>
      {[0, 90, 180, 270].map((r) => (
        <path key={r} d={petal} transform={`rotate(${r} 24 24)`} />
      ))}
    </svg>
  )
}

const DEFAULT_CENTER: BeamCenter = { name: "Workbench" }
const DEFAULT_LEFT: BeamTool[] = []
const DEFAULT_RIGHT: BeamTool[] = []

/* ---------- Styles ---------- */

const css = /* css */ `
.ui-ibm {
  --ui-ibm-ink: #171717;
  --ui-ibm-text: #404040;
  --ui-ibm-muted: #8f8f8f;
  --ui-ibm-faint: #b5b5b5;
  --ui-ibm-line: #e2e2e2;
  --ui-ibm-line-hi: #a9c0ff;
  --ui-ibm-card: #ffffff;
  --ui-ibm-tray: #f0f0f0;
  --ui-ibm-accent: #2f6bff;
  /* Pulse: clear tail, accent body, a pale tip that reads as light */
  --ui-ibm-pulse: #2f6bff;
  --ui-ibm-tip-color: #b9cdff;
  --ui-ibm-ring: rgba(47, 107, 255, 0.2);
  --ui-ibm-glow: rgba(47, 107, 255, 0.26);
  --ui-ibm-hub: #171717;
  --ui-ibm-hub-mark: #ffffff;
  --ui-ibm-hub-edge: rgba(0, 0, 0, 0.9);
  --ui-ibm-tooltip: #171717;
  --ui-ibm-tooltip-text: #ffffff;
  --ui-ibm-shadow: 0 0 0 1px rgba(0, 0, 0, 0.07), 0 1px 2px rgba(0, 0, 0, 0.04), 0 8px 18px -10px rgba(0, 0, 0, 0.18);
  --ui-ibm-focus: rgba(23, 23, 23, 0.22);
  --ui-ibm-ease: ${EASE};
  position: relative;
  width: 100%;
  container-type: inline-size;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px;
  color: var(--ui-ibm-text);
  -webkit-tap-highlight-color: transparent;
}
.ui-ibm *, .ui-ibm *::before, .ui-ibm *::after { box-sizing: border-box; }

/* ---------- Beams ---------- */

/* Absolute, so it paints below the (positioned) tiles */
.ui-ibm__beams {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}
.ui-ibm__line {
  fill: none;
  stroke: var(--ui-ibm-line);
  stroke-width: 1.5;
  stroke-linecap: round;
  transition: stroke 300ms var(--ui-ibm-ease), opacity 300ms var(--ui-ibm-ease);
}
.ui-ibm__line[data-off] { stroke: var(--ui-ibm-faint); stroke-dasharray: 2 5; opacity: 0.75; }
.ui-ibm__line[data-state="down"] { stroke: var(--destructive, #ef4444); stroke-dasharray: 5 5; stroke-width: 1.75; opacity: 0.85; }
.ui-ibm__line[data-state="degraded"] { stroke: var(--warning, #f59e0b); stroke-dasharray: 4 4; opacity: 0.85; }
.ui-ibm[data-focus] .ui-ibm__line:not([data-focus]) { opacity: 0.35; }
.ui-ibm__line[data-focus]:not([data-off]):not([data-state="down"]):not([data-state="degraded"]) { stroke: var(--ui-ibm-line-hi); }
.ui-ibm__line[data-focus][data-state="down"],
.ui-ibm__line[data-focus][data-state="degraded"] { opacity: 1; }

.ui-ibm__pulse { opacity: 0; transition: opacity 240ms ease; }
.ui-ibm__pulse path { fill: none; stroke-linecap: round; transition: opacity 300ms var(--ui-ibm-ease); }
.ui-ibm__core { stroke-width: 2; }
.ui-ibm__glow { stroke-width: 6; opacity: 0.45; }
.ui-ibm[data-focus] .ui-ibm__pulse:not([data-focus]) path { opacity: 0.25; }
.ui-ibm__pulse[data-focus] .ui-ibm__glow { opacity: 0.7; }
.ui-ibm__stop-tail { stop-color: var(--ui-ibm-pulse); stop-opacity: 0; }
.ui-ibm__stop-mid { stop-color: var(--ui-ibm-pulse); stop-opacity: 0.9; }
.ui-ibm__stop-head { stop-color: var(--ui-ibm-tip-color); stop-opacity: 1; }

/* ---------- Layout: side by side, stacked on narrow widths ---------- */

.ui-ibm__scene {
  --ui-ibm-stack: 0;
  display: grid;
  grid-template-columns: auto minmax(40px, 1fr) auto minmax(40px, 1fr) auto;
  grid-template-areas: "in . hub . out";
  align-items: center;
  padding: 6px 0;
}
.ui-ibm__group { display: flex; flex-direction: column; gap: 18px; }
.ui-ibm__group--in { grid-area: in; }
.ui-ibm__group--out { grid-area: out; }

/* ---------- Tools ---------- */

.ui-ibm__tool {
  position: relative;
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  padding: 0;
  border: 0;
  border-radius: 18px;
  background: var(--ui-ibm-card);
  box-shadow: var(--ui-ibm-shadow);
  color: var(--ui-ibm-ink);
  font: inherit;
  cursor: pointer;
  transition: background-color 300ms var(--ui-ibm-ease), box-shadow 300ms var(--ui-ibm-ease);
}
.ui-ibm__tool:focus-visible { outline: 2px solid var(--ui-ibm-focus); outline-offset: 3px; }
.ui-ibm__logo {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  transition: transform 300ms var(--ui-ibm-ease), filter 300ms var(--ui-ibm-ease), opacity 300ms var(--ui-ibm-ease);
}
.ui-ibm__logo > svg { width: 100%; height: 100%; }
@media (hover: hover) {
  .ui-ibm__tool:hover .ui-ibm__logo { transform: scale(1.08); }
}
.ui-ibm__tool[data-off] { background: var(--ui-ibm-tray); }
.ui-ibm__tool[data-off] .ui-ibm__logo { filter: grayscale(1); opacity: 0.4; }
.ui-ibm__tool[data-state="down"] { box-shadow: 0 0 0 1.5px color-mix(in oklch, var(--destructive, #ef4444) 55%, transparent), 0 6px 16px -8px color-mix(in oklch, var(--destructive, #ef4444) 40%, transparent); }
.ui-ibm__tool[data-state="degraded"] { box-shadow: 0 0 0 1.5px color-mix(in oklch, var(--warning, #f59e0b) 50%, transparent), var(--ui-ibm-shadow); }

/* Arrival glow – played with the Web Animations API */
.ui-ibm__ring {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: 0 0 0 3px var(--ui-ibm-ring), 0 0 22px 2px var(--ui-ibm-glow);
  opacity: 0;
  pointer-events: none;
}

/* Tooltip: points toward the centre, so it never leaves the scene */
.ui-ibm__tip {
  --ui-ibm-tip-from: translate(-4px, -50%);
  position: absolute;
  z-index: 3;
  top: 50%;
  left: calc(100% + 10px);
  padding: 5px 9px;
  border-radius: 8px;
  background: var(--ui-ibm-tooltip);
  color: var(--ui-ibm-tooltip-text);
  font-size: 12px;
  font-weight: 500;
  line-height: 16px;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transform: var(--ui-ibm-tip-from);
  transition: opacity 180ms ease, transform 260ms var(--ui-ibm-ease);
}
.ui-ibm__group--out .ui-ibm__tip { --ui-ibm-tip-from: translate(4px, -50%); left: auto; right: calc(100% + 10px); }
.ui-ibm__tip-state { opacity: 0.6; font-weight: 400; }
.ui-ibm__tool[data-tip] .ui-ibm__tip { opacity: 1; transform: translate(0, -50%); }

/* ---------- Centre ---------- */

.ui-ibm__center {
  grid-area: hub;
  position: relative;
  display: grid;
  place-items: center;
  width: 80px;
  height: 80px;
  border-radius: 24px;
  background: var(--ui-ibm-hub);
  box-shadow: 0 0 0 1px var(--ui-ibm-hub-edge), inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 14px 28px -12px rgba(0, 0, 0, 0.38);
  color: var(--ui-ibm-hub-mark);
}
.ui-ibm__mark { display: grid; width: 36px; height: 36px; fill: currentColor; }
.ui-ibm__mark > svg { width: 100%; height: 100%; }
.ui-ibm__ring--center { inset: -1px; }

/* Status chip under the hub – absolute, so the hub itself stays centred on the beams */
.ui-ibm__chip {
  position: absolute;
  top: calc(100% + 12px);
  left: 50%;
  translate: -50% 0;
  display: block;
  height: 26px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-ibm-card);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.07), 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: width 320ms var(--ui-ibm-ease);
}
.ui-ibm__chip-inner {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  width: max-content;
  height: 26px;
  padding: 0 11px 0 10px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-ibm-text);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.ui-ibm__status { display: inline-block; animation: ui-ibm-in 320ms var(--ui-ibm-ease) both; }
.ui-ibm__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ui-ibm-accent);
  transition: background-color 300ms ease;
}
.ui-ibm__dot[data-idle] { background: var(--ui-ibm-faint); }
.ui-ibm__center[data-syncing] .ui-ibm__dot { animation: ui-ibm-breathe 1.1s ease-in-out infinite; }

.ui-ibm__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@keyframes ui-ibm-in { from { opacity: 0; transform: translateY(6px); filter: blur(2px); } to { opacity: 1; transform: none; filter: none; } }
@keyframes ui-ibm-breathe { 50% { box-shadow: 0 0 0 3px var(--ui-ibm-ring); } }

/* Narrow: senders above, receivers below, vertical beams */
@container (max-width: 459px) {
  .ui-ibm__scene {
    --ui-ibm-stack: 1;
    grid-template-columns: 1fr;
    grid-template-areas: "in" "hub" "out";
    justify-items: center;
    row-gap: 78px;
    padding: 0 0 4px;
  }
  /* Many tools in a row: the tiles get smaller (down to 36px) instead of running past the edge */
  .ui-ibm__group { flex-direction: row; justify-content: center; width: 100%; gap: clamp(8px, 4cqw, 34px); }
  .ui-ibm__tool { flex: 0 1 56px; width: auto; min-width: 36px; height: auto; aspect-ratio: 1; border-radius: 17px; }
  .ui-ibm__center { width: 76px; height: 76px; border-radius: 23px; }
  /* Tooltips sit between the rows; the outer tools align theirs to their edge */
  .ui-ibm__tip,
  .ui-ibm__group--out .ui-ibm__tip {
    --ui-ibm-tip-from: translate(-50%, -4px);
    top: calc(100% + 8px);
    right: auto;
    left: 50%;
  }
  .ui-ibm__group--out .ui-ibm__tip { --ui-ibm-tip-from: translate(-50%, 4px); top: auto; bottom: calc(100% + 8px); }
  .ui-ibm__tool[data-tip] .ui-ibm__tip { transform: translate(-50%, 0); }
  .ui-ibm__tool:first-child .ui-ibm__tip { left: 0; translate: 50% 0; }
  .ui-ibm__tool:last-child .ui-ibm__tip { left: 100%; translate: -50% 0; }
}

/* Touch: the tiles are already 56px+; tooltips are shown after a tap instead of on hover */
@media (hover: none) and (pointer: coarse) {
  .ui-ibm__tool { min-width: 44px; min-height: 44px; }
}

@media (prefers-reduced-motion: reduce) {
  .ui-ibm__line, .ui-ibm__tool, .ui-ibm__logo, .ui-ibm__tip, .ui-ibm__chip, .ui-ibm__dot { transition: none; }
  .ui-ibm__status, .ui-ibm__center[data-syncing] .ui-ibm__dot { animation: none; }
}

/* Dark mode: follows a .dark class or data-theme="dark" on any ancestor, e.g. <html> */
:where(.dark, [data-theme="dark"]) .ui-ibm {
  --ui-ibm-ink: #ededed;
  --ui-ibm-text: #c8c8cc;
  --ui-ibm-muted: #8b8b92;
  --ui-ibm-faint: #5c5c63;
  --ui-ibm-line: #2e2e33;
  --ui-ibm-line-hi: #4b5f9e;
  --ui-ibm-card: #19191b;
  --ui-ibm-tray: #111113;
  --ui-ibm-accent: #6d8bff;
  --ui-ibm-pulse: #6d8bff;
  --ui-ibm-tip-color: #ffffff;
  --ui-ibm-ring: rgba(109, 139, 255, 0.24);
  --ui-ibm-glow: rgba(109, 139, 255, 0.3);
  --ui-ibm-hub: #26262a;
  --ui-ibm-hub-mark: #ffffff;
  --ui-ibm-hub-edge: rgba(255, 255, 255, 0.12);
  --ui-ibm-tooltip: #ededed;
  --ui-ibm-tooltip-text: #111113;
  --ui-ibm-shadow: 0 0 0 1px #2a2a2e, 0 1px 2px rgba(0, 0, 0, 0.3), 0 8px 18px -10px rgba(0, 0, 0, 0.6);
  --ui-ibm-focus: rgba(255, 255, 255, 0.3);
}
:where(.dark, [data-theme="dark"]) .ui-ibm__chip { box-shadow: 0 0 0 1px #2a2a2e, 0 1px 2px rgba(0, 0, 0, 0.3); }
`
