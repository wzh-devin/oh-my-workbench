import { verify } from "@workbench/verification"
import { z } from "zod"
import {
  noteSchema,
  noteViewSchema,
  type ViewContent,
  notebookSchema,
  revisionSchema,
  type NoteContent,
  type Target,
} from "../model/model"
import type { RuleDocument } from "@workbench/rules-core"

export class NoteApiError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message)
    this.name = "NoteApiError"
  }
}
/** 校验信封和响应；正文仅经过当前请求，不进入公共工作台缓存。 */
const request = async <T>(
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  signal?: AbortSignal,
  context = ""
): Promise<T> => {
  const response = await fetch("/api/notes" + path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(context ? { "X-Notes-Context": context } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const failure = z
      .object({ message: z.string().min(1).max(200) })
      .safeParse(payload)
    throw new NoteApiError(
      failure.success ? failure.data.message : "记事本暂不可用，请重试",
      response.status
    )
  }
  const parsed = z
    .object({ code: z.literal(0), data: schema })
    .safeParse(payload)
  if (!parsed.success) throw new Error("记事本响应格式错误，请重试")
  return parsed.data.data
}
export const attachmentUploadSchema = z.object({
  url: z.string().min(1),
  name: z.string().min(1),
  contentType: z.string(),
  size: z.number().int().nonnegative(),
  isImage: z.boolean(),
})
export type AttachmentUpload = z.infer<typeof attachmentUploadSchema>

export const linkPreviewSchema = z.object({
  url: z.string().min(1),
  title: z.string(),
  description: z.string(),
  siteName: z.string(),
  icon: z.string(),
  image: z.string(),
})
export type LinkPreview = z.infer<typeof linkPreviewSchema>

const pageSchema = z.object({
  records: z.array(noteSchema),
  total: z.number().int().nonnegative(),
  pageNum: z.number().int().positive(),
  pageSize: z.number().int().positive(),
})
export type NoteQuery = {
  viewId?: string
  pageNum: number
  pageSize: number
  scope: string
  notebookId: string
  search: string
  filterQuery?: RuleDocument
}
/** Keep each editor context local to its own requests. */
export const createNoteApi = (initialContext = "") => {
  let context = initialContext
  const call = <T>(
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
    signal?: AbortSignal
  ) => request(path, schema, body, signal, context)
  return {
    rotateContext: () => {
      context = crypto.randomUUID()
    },
    views: (signal?: AbortSignal) =>
      call("/views", z.array(noteViewSchema), undefined, signal),
    saveView: (content: ViewContent, target?: Target) =>
      call("/views/" + (target ? "update" : "save"), noteViewSchema, {
        ...content,
        ...(target ? { id: target.id, version: target.version } : {}),
      }),
    deleteView: (target: Target) => call("/views/delete", z.null(), target),
    notebooks: (signal?: AbortSignal) =>
      call("/notebooks", z.array(notebookSchema), undefined, signal),
    saveNotebook: (name: string, target?: Target) =>
      call("/notebooks/" + (target ? "update" : "save"), notebookSchema, {
        name,
        ...(target ? { id: target.id, version: target.version } : {}),
      }),
    /** 加锁直接生效；解除前当前访问上下文须已通过密码或通行密钥验证。 */
    lockNotebook: (target: Target, requiresUnlock: boolean) =>
      call("/notebooks/lock", notebookSchema, {
        id: target.id,
        version: target.version,
        requiresUnlock,
      }),
    deleteNotebook: (target: Target) =>
      call("/notebooks/deleteBatch", z.null(), {
        targets: [{ id: target.id, version: target.version }],
      }),
    page: (query: NoteQuery, signal?: AbortSignal) =>
      call("/page", pageSchema, query, signal),
    metadata: (id: string, signal?: AbortSignal) =>
      call("/" + id + "/metadata", noteSchema, undefined, signal),
    detail: (id: string, signal?: AbortSignal) =>
      call(
        "/" + id,
        noteSchema.extend({ markdown: z.string() }),
        undefined,
        signal
      ),
    save: (content: NoteContent, requestId: string, target?: Target) =>
      call(target ? "/update" : "/save", noteSchema, {
        ...content,
        requestId,
        ...(target ? { id: target.id, version: target.version } : {}),
      }),
    /** 单篇和多篇沿用同一版本校验和解锁上下文。 */
    batch: (action: "delete" | "restore" | "purge", targets: Target[]) =>
      call("/" + action + "Batch", z.null(), {
        targets: targets.map(({ id, version }) => ({ id, version })),
      }),
    /** Keep both requests bound to the editor that opened the verification window. */
    unlock: () => {
      const editor = context
      return verify({
        isCurrent: () => editor === context,
        challenge: (signal) =>
          call(
            "/challenge",
            z
              .object({
                origin: z.string(),
                session: z.string(),
                challenge: z.string(),
              })
              .transform(({ origin, ...target }) => ({
                ...target,
                workbench: origin,
              })),
            {},
            signal
          ),
        complete: (proof) =>
          call("/unlock", z.object({ expiresAt: z.string() }), { proof }),
      })
    },
    lock: () => call("/lock", z.null(), {}),
    revisions: (id: string, signal?: AbortSignal) =>
      call("/" + id + "/revisions", z.array(revisionSchema), undefined, signal),
    revision: (id: string, revision: string, signal?: AbortSignal) =>
      call(
        "/" + id + "/revisions/" + revision,
        revisionSchema.extend({ markdown: z.string() }),
        undefined,
        signal
      ),
    restoreRevision: (target: Target, revision: string) =>
      call(
        "/" + target.id + "/revisions/" + revision + "/restore",
        noteSchema,
        { version: target.version }
      ),
    /** Send the file under the current editor lease and an existing note. */
    uploadAttachment: async (
      id: string,
      file: File
    ): Promise<AttachmentUpload> => {
      const form = new FormData()
      form.append("file", file)
      const response = await fetch("/api/notes/" + id + "/attachments", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "X-Notes-Context": context },
        body: form,
      })
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const failure = z
          .object({ message: z.string().min(1).max(200) })
          .safeParse(payload)
        throw new NoteApiError(
          failure.success ? failure.data.message : "文件转存失败，请重试",
          response.status
        )
      }
      const parsed = z
        .object({ code: z.literal(0), data: attachmentUploadSchema })
        .safeParse(payload)
      if (!parsed.success) throw new Error("文件转存响应格式错误")
      return parsed.data.data
    },
  }
}
export const noteApi = createNoteApi()
export type NoteApi = ReturnType<typeof createNoteApi>
