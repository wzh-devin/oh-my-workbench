export const ACTIVITY_TIME_ZONE = "Asia/Shanghai"
const DAY_MS = 86400000
const dayFormat = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: ACTIVITY_TIME_ZONE,
})

export type ActivityRange = { from: Date; to: Date }
export type ActivityCounts = Record<
  "todos" | "mail" | "assets",
  Record<string, number>
>

/** 与后端每日汇总使用相同日历日，避免浏览器时区改变统计归属。 */
export const activityDay = (date: Date) => dayFormat.format(date)

/** 日历只编辑日期，用浏览器本地正午承载统计日，避免时区转换移动选中格。 */
export const toActivityCalendarDate = (date: Date) =>
  new Date(`${activityDay(date)}T12:00:00`)

/** 日历选定的年月日重新投影为统计时区的日期，不转换其日历日。 */
export const fromActivityCalendarDate = (date: Date) => {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return new Date(`${date.getFullYear()}-${month}-${day}T12:00:00+08:00`)
}

/** 最近 N 天包含今天；不依赖记录的最新时间或是否存在数据。 */
export const recentActivityRange = (now: Date, days = 7): ActivityRange => {
  const span = Math.max(1, Math.floor(days))
  const to = new Date(`${activityDay(now)}T12:00:00+08:00`)
  return { from: new Date(to.getTime() - (span - 1) * DAY_MS), to }
}

/** 按指定天数生成单序列的每日走势点，供 KPI 迷你趋势图使用。 */
export const recentDailySeries = (
  counts: Record<string, number>,
  now: Date,
  days = 7
) => {
  const { from, to } = recentActivityRange(now, days)
  const start = Date.parse(`${activityDay(from)}T12:00:00+08:00`)
  const end = Date.parse(`${activityDay(to)}T12:00:00+08:00`)
  return Array.from({ length: (end - start) / DAY_MS + 1 }, (_, index) => {
    const date = activityDay(new Date(start + index * DAY_MS))
    return {
      date,
      day: date.slice(5).replace("-", "/"),
      value: counts[date] ?? 0,
    }
  })
}

/** 在选定区间补齐零值日期，逐日直接查汇总，不遍历业务记录。 */
export const workbenchActivity = (
  counts: ActivityCounts,
  range: ActivityRange
) => {
  const start = Date.parse(`${activityDay(range.from)}T12:00:00+08:00`)
  const end = Date.parse(`${activityDay(range.to)}T12:00:00+08:00`)
  return Array.from({ length: (end - start) / DAY_MS + 1 }, (_, index) => {
    const date = activityDay(new Date(start + index * DAY_MS))
    return {
      date,
      day: date.slice(5).replace("-", "/"),
      todos: counts.todos[date] ?? 0,
      mail: counts.mail[date] ?? 0,
      assets: counts.assets[date] ?? 0,
    }
  })
}
