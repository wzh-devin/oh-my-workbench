import { z } from "zod"
import type { AssetOverview } from "@/features/assets/model/model"

const timestamp = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)), "日期格式不正确")
const connectionStatus = z.enum(["connected", "error", "paused"])
const namedRecord = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100),
})
// 允许输入未完成的地址，避免校验期间 new URL 抛错中断编辑。
const storageEndpointSchema = z
  .string()
  .trim()
  .refine(
    (value) =>
      /^https?:\/\/[^\s/@?#\\]+\/*$/i.test(value) && URL.canParse(value),
    "请输入 HTTP(S) 服务地址，不含路径、凭证或查询参数"
  )
export const storageSchema = namedRecord.extend({
  version: z.number().int().nonnegative().optional(),
  region: z.string().optional(),
  prefix: z.string().optional(),
  enabled: z.boolean().optional(),
  locked: z.boolean().optional(),
  endpoint: storageEndpointSchema,
  publicEndpoint: z.union([z.literal(""), storageEndpointSchema]).optional(),
  addressingStyle: z.enum(["path", "virtual"]).optional(),
  bucket: z
    .string()
    .regex(
      /^(?!.*\.\.)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
      "请输入 3–63 位小写字母、数字、点或连字符，首尾须为字母或数字，点不能连续"
    ),
  status: connectionStatus,
  lastSync: timestamp.nullable(),
  error: z.string().nullable(),
})

const assetLocation = {
  version: z.number().int().nonnegative().optional(),
  legacyId: z.string().nullable().optional(),
  parentId: z.string().min(1).nullable().default(null),
  starred: z.boolean().default(false),
  locked: z.boolean().optional(),
  inheritedLocked: z.boolean().optional(),
  trashedAt: timestamp.nullable().default(null),
  updatedAt: timestamp.nullable().default(null),
  lastOpenedAt: timestamp.nullable().default(null),
}
export const assetFolderSchema = namedRecord.extend({
  size: z.number().nonnegative().optional(),
  fileCount: z.number().int().nonnegative().optional(),
  name: z.string().min(1).max(200),
  connectionId: z.string().min(1),
  createdAt: timestamp,
  ...assetLocation,
})

export const storageInputSchema = z.object({
  name: z.string().trim().max(100, "名称最多 100 个字符"),
  bucket: z
    .string()
    .trim()
    .min(1, "请输入已有的存储桶名称")
    .pipe(storageSchema.shape.bucket),
  endpoint: z
    .string()
    .trim()
    .min(1, "请输入 S3 服务地址")
    .pipe(storageEndpointSchema),
  region: z.string().trim().max(64, "Region 最多 64 个字符"),
  prefix: z
    .string()
    .max(200, "管理前缀最多 200 个字符")
    .refine(
      (value) =>
        value
          .split("/")
          .every(
            (part) =>
              part &&
              part === part.trim() &&
              part !== "." &&
              part !== ".." &&
              !/[\\\p{Cc}]/u.test(part)
          ),
      "请输入有效目录，如 workbench/files，不要以 / 开头或结尾"
    ),
  publicEndpoint: z
    .string()
    .trim()
    .pipe(
      z.union([z.literal(""), storageEndpointSchema], {
        error: "请输入有效的公开 HTTP(S) 地址，不含路径、凭证或查询参数",
      })
    ),
  accessKey: z.string().max(256, "Access Key 最多 256 个字符"),
  secretKey: z.string().max(512, "Secret Key 最多 512 个字符"),
})
export const workbenchSchema = z
  .object({
    connections: z.array(storageSchema),
    assetFolders: z.array(assetFolderSchema).default([]),

    assets: z.array(
      z.object({
        id: z.string(),
        connectionId: z.string(),
        name: z.string(),
        size: z.number().nonnegative(),
        type: z.string(),
        createdAt: timestamp,
        origin: z.enum(["sample", "upload", "remote"]),
        ...assetLocation,
      })
    ),
  })
  .refine((value) => {
    const storageIds = new Set(value.connections.map((record) => record.id))
    return [...value.assets, ...value.assetFolders].every((record) =>
      storageIds.has(record.connectionId)
    )
  }, "记录关联的来源不存在")
  .refine((value) => {
    const folderMap = new Map(
      value.assetFolders.map((folder) => [folder.id, folder])
    )
    const entries = [...value.assets, ...value.assetFolders]
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length)
      return false
    return entries.every((entry) => {
      const visited = new Set([entry.id])
      let parentId = entry.parentId
      while (parentId) {
        const parent = folderMap.get(parentId)
        if (
          !parent ||
          parent.connectionId !== entry.connectionId ||
          visited.has(parentId) ||
          visited.size > 64
        )
          return false
        visited.add(parentId)
        parentId = parent.parentId
      }
      return true
    })
  }, "文件目录无效或包含循环关联")

export type Workbench = z.infer<typeof workbenchSchema> & {
  assetSummary?: AssetOverview
}
export type StorageConnection = Workbench["connections"][number]
export type Asset = Workbench["assets"][number]
export type AssetFolder = Workbench["assetFolders"][number]
export type ConnectionStatus = z.infer<typeof connectionStatus>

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
