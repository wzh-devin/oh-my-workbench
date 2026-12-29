import type { Workbench } from "@/features/workbench/model/model"
import { assetName, folderTrail } from "./asset-rules"
import { createFolder, getAssets } from "./store"
import { enqueueUploads } from "./upload-queue"

export const MAX_UPLOAD_FILES = 200
export const MAX_UPLOAD_FILE_SIZE = 10 * 1024 ** 3

/** 校验整批文件路径与大小，按相对路径补齐逻辑目录后加入上传队列。 */
export async function enqueueAssetFiles(
  data: Workbench,
  targetId: string,
  parentId: string | null,
  files: File[]
) {
  if (!files.length) return
  if (
    files.length > MAX_UPLOAD_FILES ||
    files.some((file) => file.size > MAX_UPLOAD_FILE_SIZE)
  ) {
    throw new Error("每批最多 200 个文件，单文件最大 10 GiB")
  }
  const baseDepth = folderTrail(data, parentId).length
  // 先校验整批路径，再逐级建立逻辑目录，避免非法路径导致部分上传。
  for (const file of files) {
    const segments = (file.webkitRelativePath || file.name).split("/")
    if (segments.length + baseDepth > 64) {
      throw new Error("目录最多 64 层")
    }
    segments.forEach(assetName)
  }
  const directoryMap = new Map<string, string>()
  for (const file of files) {
    let parent = parentId
    let path = ""
    for (const name of (file.webkitRelativePath || file.name)
      .split("/")
      .slice(0, -1)) {
      path += `/${name}`
      let id = directoryMap.get(path)
      if (!id) {
        id =
          getAssets().overview.folders.find(
            (folder) =>
              folder.connectionId === targetId &&
              folder.parentId === parent &&
              folder.name.toLocaleLowerCase() === name.toLocaleLowerCase()
          )?.id ?? (await createFolder(targetId, parent, name))
        directoryMap.set(path, id)
      }
      parent = id
    }
    await enqueueUploads(targetId, parent, [file])
  }
}
