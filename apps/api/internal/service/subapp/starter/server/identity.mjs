import { createPublicKey, verify } from "node:crypto"

let keys

/** Load only the deployment's pinned Ed25519 verification keys. */
function gatewayKeys() {
  const result = new Map()
  for (const key of JSON.parse(process.env.OMW_IDENTITY_JWKS).keys) {
    if (!key.kid || result.has(key.kid) || key.alg !== "EdDSA" ||
        key.kty !== "OKP" || key.crv !== "Ed25519")
      throw new Error("Invalid gateway key")
    result.set(key.kid, createPublicKey({ key, format: "jwk" }))
  }
  return result
}

/** Authenticate a browser request or a specific private action. Never use caller-supplied user IDs. */
export function identity(request, mode = "") {
  keys ??= gatewayKeys()
  const token = request.headers.get("X-Omw-Identity")
  if (!token || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null
  const [head, body, signature] = token.split(".")
  let header, claims
  try {
    header = JSON.parse(Buffer.from(head, "base64url"))
    claims = JSON.parse(Buffer.from(body, "base64url"))
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
  const key = keys.get(header?.kid)
  if (!key || header.alg !== "EdDSA" ||
      !verify(null, Buffer.from(head + "." + body), key, Buffer.from(signature, "base64url")))
    return null
  const { OMW_APP_ID: app, OMW_DEPLOYMENT_ID: deployment } = process.env
  const now = Date.now() / 1000
  if (!app || !deployment || claims?.iss !== "omw-gateway" || claims.dep !== deployment ||
      !(claims.aud === app || (Array.isArray(claims.aud) && claims.aud.includes(app))) ||
      !Number.isFinite(claims.exp) || now >= claims.exp ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || now < claims.nbf)) ||
      typeof claims.sub !== "string" || !claims.sub) return null
  if (mode) {
    if (!["agent", "workbench"].includes(claims.via) || claims.mode !== mode ||
        typeof claims.jti !== "string" || !claims.jti) return null
  } else if (claims.via !== "browser" || !/^[0-9a-f]{64}$/.test(claims.sid) || !claims.workbench) {
    return null
  }
  return claims
}

/** Bind the signed operation to its request and return the receipt expected by the gateway. */
export async function dispatchAction(request, action) {
  const mode = new URL(request.url).pathname.slice("/__actions/".length)
  if (typeof action !== "function" || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(mode))
    return new Response(null, { status: 404 })
  if (request.method !== "POST") return new Response(null, { status: 405 })
  const who = identity(request, mode)
  if (!who) return new Response(null, { status: 403 })
  let body
  try {
    body = await request.json()
  } catch (error) {
    if (error instanceof SyntaxError) return new Response(null, { status: 400 })
    throw error
  }
  if (body?.requestId !== who.jti || !body.input ||
      typeof body.input !== "object" || Array.isArray(body.input))
    return new Response(null, { status: 400 })
  const { requestId, input } = body
  const result = await action({ mode, requestId, input, userId: who.sub, via: who.via })
  if (result === undefined) throw new Error("Missing action result")
  return Response.json({ requestId, result }, { headers: { "Cache-Control": "no-store" } })
}
