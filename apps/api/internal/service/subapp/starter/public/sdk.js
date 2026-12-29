/** Create a text-only element without interpreting untrusted markup. */
export function element(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

/** Call a same-origin JSON route, keeping credentials away from redirects. */
export async function api(path, options = {}) {
  const url = new URL(path, location.origin)
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/"))
    throw new Error("无效的应用接口")
  const response = await fetch(url, { ...options, redirect: "error", mode: "same-origin" })
  if (!response.ok) throw new Error("请求失败 (" + response.status + ")")
  return response.status === 204 ? null : response.json()
}
