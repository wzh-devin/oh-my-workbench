/** Resolve a deployment grant for a TCP client. Keep the original TLS server name. */
export function endpoint(host, port) {
  const routes = JSON.parse(process.env.OMW_EGRESS_ROUTES || "{}")
  const listener = routes[host.toLowerCase() + ":" + port]
  if (!listener || !process.env.OMW_EGRESS_GATEWAY)
    throw new Error("请在应用部署配置中授权该网络目标")
  return { host: process.env.OMW_EGRESS_GATEWAY, port: listener }
}
