import type { AssistantMessageEventStream } from "@mariozechner/pi-ai"

export type StreamIdleWatchdog = {
  signal: AbortSignal
  close: () => void
  wrap: (stream: AssistantMessageEventStream) => AssistantMessageEventStream
}

/**
 * 为单次模型流式调用创建空闲超时看门狗（Decorator）。
 * 只要底层 EventStream 持续产出事件就重置计时器，避免长推理或大文件流式写入被总时长上限误杀；
 * 仅在连续 idleTimeoutMs 无任何事件时中止本次请求并回调 onTimeout。
 */
export function createStreamIdleWatchdog(
  idleTimeoutMs: number,
  outerSignals: AbortSignal[],
  onTimeout: () => void,
): StreamIdleWatchdog {
  const idleController = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false

  const disarm = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  const arm = () => {
    disarm()
    if (closed || idleController.signal.aborted) return
    timer = setTimeout(() => {
      if (closed) return
      closed = true
      onTimeout()
      idleController.abort(new Error("stream idle timeout"))
    }, idleTimeoutMs)
    timer.unref?.()
  }

  const close = () => {
    if (closed) return
    closed = true
    disarm()
  }

  const combinedSignal = AbortSignal.any([
    ...outerSignals,
    idleController.signal,
  ])
  if (combinedSignal.aborted) {
    close()
  } else {
    combinedSignal.addEventListener("abort", close, { once: true })
    arm()
  }

  return {
    signal: combinedSignal,
    close,
    wrap(stream) {
      // 兜底监听流终结，防止调用方未完整消费迭代器导致定时器残留。
      void stream.result().then(close, close)
      return new Proxy(stream, {
        get(target, prop, receiver) {
          if (prop === Symbol.asyncIterator) {
            return async function* () {
              try {
                for await (const event of target) {
                  arm()
                  yield event
                }
              } finally {
                close()
              }
            }
          }
          const value = Reflect.get(target, prop, receiver)
          return typeof value === "function" ? value.bind(target) : value
        },
      })
    },
  }
}
