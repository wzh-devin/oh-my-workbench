import { useState } from "react"
import {
  modelApi,
  type CodexDevice,
  type ProviderDetail,
} from "../api/model-api"
import { useSettingsAction } from "../model/settings-state"

/** Wait between server-directed polls and stop as soon as the editor closes. */
async function waitToPoll(milliseconds: number, signal: AbortSignal) {
  signal.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", cancel)
      resolve()
    }, milliseconds)
    const cancel = () => {
      window.clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener("abort", cancel, { once: true })
  })
}

/** Keep device codes in the open editor and reuse its request cancellation. */
export function useCodexLogin() {
  const [device, setDevice] = useState<CodexDevice>()
  const [error, setError] = useState("")
  const action = useSettingsAction()

  const cancel = () => {
    action.cancel()
    setDevice(undefined)
    setError("")
  }
  const start = async (
    input: { name: string; id?: string; version?: number },
    onSuccess: (provider: ProviderDetail) => void
  ) => {
    if (action.pending) return
    setError("")
    const result = await action.run(async (signal) => {
      const current = await modelApi.startCodexLogin(input, signal)
      signal.throwIfAborted()
      setDevice(current)
      let delay = current.pollAfterMs
      for (;;) {
        await waitToPoll(delay, signal)
        const status = await modelApi.pollCodexLogin(current.flowId, signal)
        if ("provider" in status) return status.provider
        delay = status.pollAfterMs
      }
    })
    if (!result) return
    setDevice(undefined)
    if ("error" in result) setError(result.error)
    else onSuccess(result.data)
  }
  return { device, error, pending: action.pending, start, cancel }
}
