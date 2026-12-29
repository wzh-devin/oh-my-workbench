export interface VerificationTarget {
  workbench: string
  session: string
  challenge: string
}

export interface VerificationOptions<T> {
  challenge: (signal: AbortSignal) => Promise<VerificationTarget>
  complete: (proof: string) => Promise<T>
  isCurrent?: () => boolean
}

const timeoutMs = 120_000
const hexDigest = /^[0-9a-f]{64}$/

/** Start from a user gesture and deliver one verified-window reply to the app's own backend. */
export async function verify<T>({
  challenge,
  complete,
  isCurrent,
}: VerificationOptions<T>): Promise<T> {
  // Opening after the network request would lose the user gesture in some browsers.
  const popup = window.open(
    "about:blank",
    "_blank",
    "popup,width=480,height=560"
  )
  if (!popup) throw new Error("请允许打开工作台验证窗口后重试")

  const controller = new AbortController()
  const expires = performance.now() + timeoutMs
  const timer = window.setInterval(() => {
    if (
      popup.closed ||
      performance.now() >= expires ||
      isCurrent?.() === false
    ) {
      controller.abort()
    }
  }, 400)
  try {
    const target = await challenge(controller.signal)
    const url = new URL("/apps/verify", target.workbench)
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.origin !== target.workbench ||
      !hexDigest.test(target.session) ||
      !hexDigest.test(target.challenge)
    ) {
      throw new Error("验证请求无效，请重试")
    }
    if (controller.signal.aborted || popup.closed || isCurrent?.() === false) {
      throw new Error("验证已取消或过期，请重试")
    }
    url.hash = new URLSearchParams({
      session: target.session,
      challenge: target.challenge,
    }).toString()

    const proof = await new Promise<string>((resolve, reject) => {
      /** Only accept a message from this exact window on the signed workbench origin. */
      function receive(event: MessageEvent) {
        if (
          event.source !== popup ||
          event.origin !== url.origin ||
          typeof event.data?.proof !== "string" ||
          !event.data.proof ||
          event.data.proof.length > 4096
        )
          return
        resolve(event.data.proof)
      }
      const { signal } = controller
      signal.addEventListener(
        "abort",
        () => reject(new Error("验证已取消或过期，请重试")),
        { once: true }
      )
      window.addEventListener("message", receive, { signal })
      popup.location.replace(url.href)
    })
    if (isCurrent?.() === false || performance.now() >= expires) {
      throw new Error("验证已取消或过期，请重试")
    }
    // Start the submission before yielding, while the editor context is still current.
    return complete(proof)
  } finally {
    window.clearInterval(timer)
    controller.abort()
    popup.close()
  }
}
