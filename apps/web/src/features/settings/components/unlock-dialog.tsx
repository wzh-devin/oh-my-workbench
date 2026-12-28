import { useEffect, useId, useState } from "react"
import {
  AlertCircleIcon,
  EyeIcon,
  EyeOffIcon,
  FingerprintIcon,
  KeyRoundIcon,
  LockOpenIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import {
  supportsPlatformPasskey,
  type PasskeyLoginApi,
} from "@/features/settings/model/passkeys"
import { Alert, AlertDescription } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
const UNLOCK_METHOD = {
  PASSKEY: "passkey",
  PASSWORD: "password",
} as const
type UnlockMethod = (typeof UNLOCK_METHOD)[keyof typeof UNLOCK_METHOD]

const DIALOG_EASE = [0.22, 1, 0.36, 1] as const
const ALERT_REVEAL = { duration: 0.15, ease: DIALOG_EASE }
const PILL_SPRING = {
  type: "spring" as const,
  visualDuration: 0.25,
  bounce: 0,
}

/** 只验证访问；凭据管理在账号安全设置，密码不会离开弹窗内存。 */
export function UnlockDialog({
  api,
  onPasskey,
  onCancel,
  onClose,
  onUnlock,
  status,
  title,
}: {
  status?: { enabled: boolean }
  title: string
  onClose: () => void
  onCancel: () => void
  onUnlock: (password: string) => Promise<void>
  onPasskey: () => Promise<void>
  api: PasskeyLoginApi
}) {
  const id = useId()
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState<UnlockMethod | null>(null)
  const [passkey, setPasskey] = useState<
    "loading" | "enabled" | "password" | "error"
  >("loading")
  const [method, setMethod] = useState<UnlockMethod>(UNLOCK_METHOD.PASSKEY)
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const available = await supportsPlatformPasskey()
      const state = available
        ? (status ?? (await api.passkeyStatus(controller.signal)))
        : null
      if (!controller.signal.aborted) {
        const next = state?.enabled ? "enabled" : "password"
        setPasskey(next)
        setMethod(
          next === "enabled" ? UNLOCK_METHOD.PASSKEY : UNLOCK_METHOD.PASSWORD
        )
      }
    })().catch(() => {
      if (!controller.signal.aborted) {
        setPasskey("error")
        setMethod(UNLOCK_METHOD.PASSWORD)
      }
    })
    return () => controller.abort()
  }, [api, retry, status])

  /** 验证成功后才关闭弹窗，取消或失败可切换验证方式。 */
  const verify = async (target: UnlockMethod) => {
    if (busy) return
    setBusy(target)
    setError("")
    try {
      if (target === UNLOCK_METHOD.PASSKEY) await onPasskey()
      else await onUnlock(password)
      setPassword("")
      onClose()
    } catch (failure) {
      setError(
        failure instanceof DOMException && failure.name === "NotAllowedError"
          ? "验证已取消，可重试或切换密码"
          : failure instanceof Error
            ? failure.message
            : "验证失败，请重试"
      )
    } finally {
      setBusy(null)
    }
  }

  const activeMethod = passkey === "enabled" ? method : UNLOCK_METHOD.PASSWORD

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={!busy}
        className="sm:max-w-sm"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 pr-6">
            <ShieldCheckIcon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <DialogTitle>{title}</DialogTitle>
          </div>
        </DialogHeader>

        <form
          onSubmit={(event) => {
            event.preventDefault()
            void verify(activeMethod)
          }}
          className="flex flex-col gap-4"
          aria-busy={!!busy}
        >
          {passkey === "loading" ? (
            <Skeleton className="h-9 w-full rounded-lg" />
          ) : passkey === "enabled" ? (
            <div
              role="radiogroup"
              aria-label="验证方式"
              className="grid grid-cols-2 gap-1 rounded-lg bg-muted/75 p-1"
            >
              {(
                [
                  {
                    value: UNLOCK_METHOD.PASSKEY,
                    label: "通行密钥",
                    icon: FingerprintIcon,
                  },
                  {
                    value: UNLOCK_METHOD.PASSWORD,
                    label: "登录密码",
                    icon: KeyRoundIcon,
                  },
                ] as const
              ).map(({ value, label, icon: Icon }) => {
                const active = activeMethod === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!!busy}
                    onClick={() => {
                      setMethod(value)
                      setError("")
                    }}
                    className={cn(
                      "relative flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="unlock-method-pill"
                        transition={PILL_SPRING}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-2xs ring-1 ring-border/60"
                      />
                    )}
                    <Icon
                      className="relative z-10 size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="relative z-10">{label}</span>
                  </button>
                )
              })}
            </div>
          ) : passkey === "error" ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground"
            >
              <span>通行密钥暂不可用</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={!!busy}
                onClick={() => {
                  setPasskey("loading")
                  setRetry((value) => value + 1)
                }}
              >
                <RefreshCwIcon className="size-3" aria-hidden="true" />
                重试
              </Button>
            </div>
          ) : null}

          <div className="relative">
            <AnimatePresence mode="popLayout" initial={false}>
              {activeMethod === UNLOCK_METHOD.PASSKEY ? (
                <motion.button
                  key="passkey-panel"
                  type="button"
                  disabled={!!busy}
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -6 }}
                  transition={ALERT_REVEAL}
                  onClick={() => void verify(UNLOCK_METHOD.PASSKEY)}
                  className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/25 py-6 text-foreground transition-[color,background-color,border-color,scale] outline-none hover:border-foreground/30 hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60 motion-reduce:transition-none"
                >
                  {busy === UNLOCK_METHOD.PASSKEY ? (
                    <Spinner className="size-6" />
                  ) : (
                    <FingerprintIcon
                      className="size-7 text-foreground/85"
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-sm font-medium">
                    {busy === UNLOCK_METHOD.PASSKEY
                      ? "正在验证…"
                      : "点击验证通行密钥"}
                  </span>
                </motion.button>
              ) : (
                <motion.div
                  key="password-panel"
                  initial={{ opacity: 0, x: 6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 6 }}
                  transition={ALERT_REVEAL}
                >
                  <Field>
                    <InputGroup>
                      <InputGroupAddon align="inline-start">
                        <KeyRoundIcon className="size-3.5" aria-hidden="true" />
                      </InputGroupAddon>
                      <InputGroupInput
                        id={id}
                        type={showPassword ? "text" : "password"}
                        disabled={!!busy}
                        autoComplete="current-password"
                        autoFocus
                        value={password}
                        placeholder="输入登录密码"
                        maxLength={24}
                        aria-label="登录密码"
                        aria-invalid={!!error}
                        aria-describedby={error ? `${id}-error` : undefined}
                        onChange={(event) => {
                          setPassword(event.target.value)
                          if (error) setError("")
                        }}
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton
                          size="icon-xs"
                          aria-label={showPassword ? "隐藏密码" : "显示密码"}
                          onClick={() => setShowPassword((prev) => !prev)}
                        >
                          {showPassword ? (
                            <EyeOffIcon
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <EyeIcon className="size-3.5" aria-hidden="true" />
                          )}
                        </InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>
                  </Field>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <AnimatePresence initial={false}>
            {error && (
              <motion.div
                key="unlock-error"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={ALERT_REVEAL}
              >
                <Alert variant="destructive" id={`${id}-error`}>
                  <AlertCircleIcon aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              </motion.div>
            )}
          </AnimatePresence>

          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!!busy}
              onClick={onCancel}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={
                !!busy || (activeMethod === UNLOCK_METHOD.PASSWORD && !password)
              }
            >
              {busy ? (
                <Spinner className="size-3.5" />
              ) : activeMethod === UNLOCK_METHOD.PASSKEY ? (
                <FingerprintIcon className="size-3.5" aria-hidden="true" />
              ) : (
                <LockOpenIcon className="size-3.5" aria-hidden="true" />
              )}
              {busy ? "验证中…" : "解锁"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
