import { toast } from "sonner"
import {
  useAssets,
  downloadRemoteAsset,
  testAssetConnection,
} from "@/features/assets/model/store"
import { getFile, saveBlob } from "./local-files"
import type { Asset, Workbench } from "./model"
/** Project the remote snapshot into the directory tree and upload dialogs. */
export function useWorkbench() {
  const { overview, busyIds } = useAssets()
  const data: Workbench = {
    assets: overview.recent,
    connections: overview.connections,
    assetFolders: overview.folders,
    assetSummary: overview,
  }
  return { data, busyIds }
}
/** Test the selected storage connection. */
export async function refreshConnection(_kind: "storage", id: string) {
  try {
    await testAssetConnection(id)
    toast.success("连接检查通过")
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "连接检查失败")
  }
}
/** Read a browser-local file selected for import. */
export async function readAsset(asset: Pick<Asset, "id" | "origin" | "type">) {
  const file = await getFile(asset.id)
  if (!file)
    throw new Error("本地文件内容不存在，可能已被浏览器清理，请重新上传。")
  return file
}

/** 预览与下载复用同一读取入口，重命名不改变文件内容索引。 */
export const downloadAsset = async (asset: Asset) =>
  asset.origin === "remote"
    ? downloadRemoteAsset(asset.id)
    : saveBlob(await readAsset(asset), asset.name)
