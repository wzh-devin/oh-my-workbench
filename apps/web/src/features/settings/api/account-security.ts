import { z } from "zod"
import { SSO_PROVIDER, type SSOProvider } from "@/features/auth/model/data"

const password = z
  .string()
  .min(6, "密码至少需要 6 个字符")
  .max(24, "密码不能超过 24 个字符")
export const changePasswordSchema = z
  .object({
    currentPassword: password,
    newPassword: password,
    confirmPassword: z.string(),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    message: "两次密码不一致",
    path: ["confirmPassword"],
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: "新密码不能与当前密码相同",
    path: ["newPassword"],
  })
  .transform(({ currentPassword, newPassword }) => ({
    currentPassword,
    newPassword,
  }))

const accountSecuritySchema = z.object({
  passwordSet: z.boolean(),
  providers: z
    .record(
      z.enum(SSO_PROVIDER),
      z.object({ configured: z.boolean(), account: z.string() })
    )
    .optional(),
})
export type AccountSecurity = z.infer<typeof accountSecuritySchema>

/** 与认证接口使用同一响应信封；密码只随当前请求发送。 */
async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  signal?: AbortSignal
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/account/security${path}`, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal,
      ...(body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error("连接账号安全服务失败，请重试", { cause: error })
  }
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const failure = z
      .object({ message: z.string().min(1).max(200) })
      .safeParse(payload)
    throw new Error(
      response.status === 401
        ? "请先登录后再试"
        : failure.success
          ? failure.data.message
          : "账号安全服务暂不可用，请重试"
    )
  }
  const parsed = z
    .object({ code: z.literal(0), data: schema })
    .safeParse(payload)
  if (!parsed.success) throw new Error("安全信息格式不正确，请重试")
  return parsed.data.data
}

export const accountSecurityApi = {
  /** 确认当前密码后跳转到服务商的授权页。 */
  bind: (provider: SSOProvider, password: string) =>
    request(
      `/sso/${provider}/bind`,
      z.object({ url: z.url({ protocol: /^https$/ }) }),
      { password }
    ),
  /** 移除当前账户的第三方登录关联。 */
  unbind: (provider: SSOProvider, password: string) =>
    request(`/sso/${provider}/unbind`, z.null(), { password }),
  passkeyStatus: (signal?: AbortSignal) =>
    request("/passkeys/status", z.object({ enabled: z.boolean() }), {}, signal),
  beginPasskeyRegistration: (password: string) =>
    request(
      "/passkeys/register/begin",
      z.object({
        publicKey: z.custom<PublicKeyCredentialCreationOptionsJSON>(
          (value) => typeof value === "object" && value !== null
        ),
      }),
      { password }
    ),
  finishPasskeyRegistration: (credential: unknown) =>
    request("/passkeys/register/finish", z.null(), credential),
  deletePasskey: (password: string) =>
    request("/passkeys/delete", z.null(), { password }),

  get: (signal?: AbortSignal) =>
    request("", accountSecuritySchema, undefined, signal),
  changePassword: async (values: Record<string, string>) => {
    const parsed = changePasswordSchema.safeParse(values)
    if (!parsed.success)
      throw new Error(parsed.error.issues[0]?.message ?? "请检查输入内容")
    await request(
      "/password",
      z.object({ token: z.string().min(1) }),
      parsed.data
    )
  },
}

const verificationSchema = z.object({
  origin: z.string().url(),
  proof: z.string().min(1),
})
export type Verification = z.infer<typeof verificationSchema>

/** Keep login credentials and the WebAuthn assertion on the workbench origin. */
export function verificationApi(session: string, challenge: string) {
  const scope = { session, challenge }
  return {
    passkeyStatus: (signal?: AbortSignal) =>
      request(
        "/verify/status",
        z.object({ enabled: z.boolean(), origin: z.string().url() }),
        scope,
        signal
      ),
    beginPasskeyLogin: () =>
      request(
        "/verify/begin",
        z.object({
          publicKey: z.custom<PublicKeyCredentialRequestOptionsJSON>(
            (v) => typeof v === "object" && v !== null
          ),
        }),
        scope
      ),
    finishPasskeyLogin: (credential: unknown) =>
      request("/verify/finish", verificationSchema, { ...scope, credential }),
    password: (password: string) =>
      request("/verify/password", verificationSchema, { ...scope, password }),
  }
}
