import { z } from "zod"
import { toast } from "sonner"
import { DownloadIcon } from "lucide-react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"

import { todoSchema } from "../model/model"
import { importTodos, useTodos } from "../model/store"

const archiveSchema = z.object({
  todoLists: z.array(
    z.object({ id: z.string().min(1), name: z.string().min(1).max(100) })
  ),
  todos: z.array(todoSchema.omit({ version: true, updatedAt: true })),
})

/** Read a user-selected archive without uploading the original file. */
export function TodoImport() {
  const { busyIds, status } = useTodos()
  /** Validate the archive before sending its task records. */
  const submit = async (file: File) => {
    if (file.size > 16 * 1024 * 1024) {
      toast.error("文件超过 16 MiB")
      return
    }
    try {
      const saved = await file.text()
      const parsed = archiveSchema.safeParse(JSON.parse(saved))
      if (!parsed.success) {
        toast.error("本地待办存档格式不正确，原始数据已保留。")
        return
      }
      if (await importTodos(parsed.data)) {
        toast.success("本地待办已导入")
      }
    } catch {
      toast.error("读取本地待办失败，请检查浏览器权限。")
    }
  }

  return (
    <DropdownMenuItem
      disabled={status !== "ready" || busyIds.length > 0}
      onClick={() => {
        const input = document.createElement("input")
        input.type = "file"
        input.accept = ".json"
        input.onchange = () => {
          const file = input.files?.[0]
          if (file) void submit(file)
        }
        input.click()
      }}
    >
      <DownloadIcon aria-hidden="true" />
      导入本地待办
    </DropdownMenuItem>
  )
}
