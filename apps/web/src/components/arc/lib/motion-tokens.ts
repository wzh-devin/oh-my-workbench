/**
 * Arc (uiarc.dev) 动效令牌：
 * - smooth: 面板、高度、布局位移（无过冲）
 * - snappy: 按压反馈、图标切换、紧凑浮层
 * - morph: 共享高亮（layoutId）、宽度形变
 */
export const motionTokens = {
  spring: {
    smooth: { type: "spring" as const, visualDuration: 0.4, bounce: 0 },
    snappy: { type: "spring" as const, visualDuration: 0.26, bounce: 0.12 },
    morph: { type: "spring" as const, visualDuration: 0.42, bounce: 0.16 },
  },
  duration: {
    instant: 0.12,
    fast: 0.16,
    exit: 0.18,
    standard: 0.24,
    considered: 0.48,
  },
  ease: {
    enter: [0.22, 1, 0.36, 1] as const,
    exit: [0.4, 0, 1, 1] as const,
    standard: [0.2, 0, 0, 1] as const,
    inOut: [0.4, 0, 0.2, 1] as const,
  },
  stagger: {
    item: 0.035,
    line: 0.08,
    word: 0.04,
    char: 0.016,
  },
} as const
