import { createRuleEditor } from "@workbench/rules-react/editor"
import type { FilterField } from "@workbench/rules-react/types"
import config from "../../../../../api/contracts/rules/assets.json"
import { folderTrail } from "./asset-rules"
import type { RemoteEntry } from "./model"

/** 日历日必须往返一致，临时输入尚未完成时跳过。 */
function assetDate(text: string, strict: boolean) {
  if (
    /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    Number.isFinite(Date.parse(text)) &&
    new Date(text).toISOString().slice(0, 10) === text
  )
    return text
  if (strict) throw new Error("请输入有效日期，格式为 YYYY-MM-DD")
}

const editor = createRuleEditor(config, {
  trim: true,
  parse: {
    /** 文件大小只接受平台上传范围内的整数字节。 */
    size(text, strict) {
      const value = Number(text)
      if (Number.isSafeInteger(value) && value >= 0 && value <= 10 * 1024 ** 3)
        return value
      if (strict) throw new Error("请输入有效的文件大小")
    },
    createdAt: assetDate,
    updatedAt: assetDate,
    lastOpenedAt: assetDate,
  },
})
export const { toRule: assetQueryToRule, toQuery: assetRuleToQuery } = editor

/** 列表与视图表单共用字段，不另建筛选面板或分叉文案。 */
export const assetRuleFields = (
  connections: { id: string; name: string }[],
  folders: RemoteEntry[]
): FilterField[] =>
  editor.buildFields({
    connectionId: {
      options: connections.map((connection) => ({
        value: connection.id,
        label: connection.name,
      })),
    },
    parentId: {
      options: [
        { value: "root", label: "根目录" },
        ...folders.map((folder) => ({
          value: folder.id,
          label: `${connections.find((source) => source.id === folder.connectionId)?.name ?? "存储"} / ${folderTrail(
            { assetFolders: folders },
            folder.id
          )
            .map((record) => record.name)
            .join(" / ")}`,
        })),
      ],
    },
  })
