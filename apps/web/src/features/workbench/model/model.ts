import { z } from "zod"
import type { AuthUser } from "@/features/auth/api/auth-api"
const localProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "请输入显示名称")
    .max(100, "显示名称最多 100 字"),
  email: z.union([z.email("请输入有效的邮箱地址").max(256), z.literal("")]),
})
export const personalProfileSchema = localProfileSchema.extend({
  avatar: z.base64().max(180000),
})
export type PersonalProfile = z.infer<typeof personalProfileSchema>

/** 首次保存前沿用本机资料。保存后以账户为准，包括主动清空的可选项。 */
export function accountProfile(
  user: AuthUser | null,
  local: z.infer<typeof localProfileSchema>
): PersonalProfile {
  if (user?.profile)
    return {
      name: user.displayName,
      email: user.email,
      avatar: user.profile.avatar ?? "",
    }
  return {
    avatar: "",
    name:
      local.name === SEED_WORKBENCH.profile.name
        ? user?.displayName || user?.username || local.name
        : local.name,
    email: local.email || user?.email || "",
  }
}

const preferencesSchema = z.looseObject({
  sidebarAppOrder: z.array(z.string().min(1)).default([]),
  notifications: z
    .object({
      todos: z.boolean().default(true),
      mail: z.boolean().default(true),
      connections: z.boolean().default(true),
    })
    .prefault({}),
})

// Keep existing browser data intact when saving platform preferences after extraction.
export const workbenchSchema = z.looseObject({
  version: z.literal(1),
  profile: localProfileSchema.prefault({ name: "我的账户", email: "" }),
  preferences: preferencesSchema.prefault({}),
  notificationReadIds: z.array(z.string()).default([]),
})
export type Workbench = z.infer<typeof workbenchSchema>
export type ConnectionStatus = "connected" | "error" | "paused"
export const SEED_WORKBENCH = workbenchSchema.parse({ version: 1 })
export { formatDateTime as formatTime } from "@/lib/format-date-time"

/** 文件与汇总容量共用 1024 进制，达到阈值后自动切换单位。 */
export const formatSize = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let size = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit++
  }
  return `${unit ? size.toFixed(2) : size} ${units[unit]}`
}
