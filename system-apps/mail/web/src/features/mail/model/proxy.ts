import { z } from "zod"

export const PROXY_MODE = {
  DIRECT: "direct",
  SHARED: "shared",
  CUSTOM: "custom",
} as const
export type ProxyMode = (typeof PROXY_MODE)[keyof typeof PROXY_MODE]

export const PROXY_SERVICE = {
  QQ: "qq",
  GMAIL: "gmail",
  PUSH: "push",
} as const
export type ProxyService = (typeof PROXY_SERVICE)[keyof typeof PROXY_SERVICE]

const endpoint = z.strictObject({ address: z.string(), username: z.string() })

/** 认证配置只从服务端接收用户名，密码输入始终从空值开始。 */
function editable<T extends z.infer<typeof endpoint>>(value: T) {
  return { ...value, authenticate: !!value.username, password: "" }
}

const route = endpoint.extend({ mode: z.enum(PROXY_MODE) }).transform(editable)
export const proxySchema = z.object({
  version: z.number().int().positive(),
  shared: endpoint.transform(editable),
  routes: z.record(z.enum(PROXY_SERVICE), route),
})
export const proxyTestSchema = z.object({
  latencyMs: z.number().int().nonnegative(),
})
export type ProxySettings = z.infer<typeof proxySchema>
export type ProxyEndpoint = ProxySettings["shared"]

/** 只提交启用的认证字段，关闭认证会清除已保存的密码。 */
export function endpointInput(value: ProxyEndpoint) {
  return {
    address: value.address.trim(),
    username: value.authenticate ? value.username.trim() : "",
    password: value.authenticate ? value.password : "",
  }
}

/** 统一代理仅提交一次，未选用的独立配置不随表单发送。 */
export function proxyInput(settings: ProxySettings) {
  const routes = Object.entries(settings.routes).map(([service, route]) => [
    service,
    route.mode === PROXY_MODE.CUSTOM
      ? { mode: route.mode, ...endpointInput(route) }
      : { mode: route.mode },
  ])
  return {
    version: settings.version,
    shared: endpointInput(settings.shared),
    routes: Object.fromEntries(routes),
  }
}
