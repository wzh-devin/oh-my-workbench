import { useEffect, useRef, useState } from "react"
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Field, FieldTitle } from "@/components/ui/field"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import type { useProviderEditor } from "../../hooks/use-provider-editor"

const COPIED_RESET_MS = 2000

/** 以结构化卡片承载设备码授权流程：一键复制、后台轮询状态与已授权操作。 */
export function CodexLoginField({
  state,
  id,
}: {
  state: Pick<
    ReturnType<typeof useProviderEditor>,
    | "codexLogin"
    | "connectCodex"
    | "formAction"
    | "providerDraft"
    | "testCurrent"
  >
  id: string
}) {
  const { device, error, pending, cancel } = state.codexLogin
  const connected = state.providerDraft.credentialConfigured
  const reducedMotion = useReducedMotion()
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (resetTimer.current) window.clearTimeout(resetTimer.current)
    }
  }, [])

  const copyCode = (code: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      toast.error("复制失败，请手动复制设备码")
      return
    }
    navigator.clipboard.writeText(code).then(
      () => {
        setCopied(true)
        if (resetTimer.current) window.clearTimeout(resetTimer.current)
        resetTimer.current = window.setTimeout(
          () => setCopied(false),
          COPIED_RESET_MS
        )
      },
      () => {
        toast.error("复制失败，请手动复制设备码")
      }
    )
  }

  const phase = device
    ? "device"
    : pending
      ? "loading"
      : connected
        ? "connected"
        : "idle"
  const transition = reducedMotion
    ? { duration: 0.15 }
    : { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const }

  return (
    <Field aria-labelledby={`${id}-authorization`}>
      <FieldTitle id={`${id}-authorization`}>账号授权</FieldTitle>
      <div className="flex min-w-0 flex-col gap-2">
        <AnimatePresence initial={false} mode="wait">
          <motion.div
            key={phase}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={transition}
          >
            {phase === "device" && device ? (
              <Item
                variant="outline"
                size="sm"
                className="flex-col items-stretch gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <ItemTitle>在 ChatGPT 中输入设备码</ItemTitle>
                  <span
                    role="status"
                    className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
                  >
                    <Spinner aria-hidden="true" />
                    等待确认
                  </span>
                </div>
                <Item variant="muted" size="xs" className="justify-between">
                  <code className="font-mono text-base font-semibold tracking-widest tabular-nums">
                    {device.userCode}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => copyCode(device.userCode)}
                  >
                    {copied ? (
                      <CheckIcon aria-hidden="true" />
                    ) : (
                      <CopyIcon aria-hidden="true" />
                    )}
                    {copied ? "已复制" : "复制设备码"}
                  </Button>
                </Item>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    className={buttonVariants({ size: "sm" })}
                    href={device.verificationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    打开 ChatGPT 授权
                    <ExternalLinkIcon aria-hidden="true" />
                  </a>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={cancel}
                  >
                    取消授权
                  </Button>
                </div>
              </Item>
            ) : phase === "loading" ? (
              <Item variant="outline" size="sm">
                <ItemMedia variant="icon">
                  <Spinner aria-hidden="true" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle role="status">正在获取设备码</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={cancel}
                  >
                    取消授权
                  </Button>
                </ItemActions>
              </Item>
            ) : phase === "connected" ? (
              <Item variant="outline" size="sm">
                <ItemMedia variant="icon">
                  <ShieldCheckIcon
                    aria-hidden="true"
                    className="text-muted-foreground"
                  />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>
                    ChatGPT 账号
                    <Badge variant="success-light">已授权</Badge>
                  </ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={state.formAction.pending}
                    onClick={() => void state.testCurrent()}
                  >
                    {state.formAction.pending && (
                      <Spinner aria-label="正在测试" />
                    )}
                    测试连接
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={
                      !state.providerDraft.name.trim() ||
                      state.formAction.pending
                    }
                    onClick={state.connectCodex}
                  >
                    重新登录
                  </Button>
                </ItemActions>
              </Item>
            ) : (
              <Item variant="outline" size="sm">
                <ItemMedia variant="icon">
                  <KeyRoundIcon
                    aria-hidden="true"
                    className="text-muted-foreground"
                  />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>ChatGPT 设备授权</ItemTitle>
                  <ItemDescription>
                    授权完成后自动保存服务商，再添加并测试模型
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      !state.providerDraft.name.trim() ||
                      state.formAction.pending
                    }
                    onClick={state.connectCodex}
                  >
                    使用 ChatGPT 登录
                  </Button>
                </ItemActions>
              </Item>
            )}
          </motion.div>
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {error && (
            <motion.div
              key="codex-error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={transition}
            >
              <Alert variant="destructive">
                <AlertCircleIcon aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Field>
  )
}
