import { useId, useRef, useState, type ChangeEvent } from "react"
import {
  EyeIcon,
  EyeOffIcon,
  LocateFixedIcon,
  RotateCcwIcon,
  UploadIcon,
  PlusIcon,
  Trash2Icon,
  LockIcon,
  LockOpenIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { DATABASE_URL, MAX_ENV_VARIABLES, readEnv } from "../model/deploy-form"
import type { EnvValueInput, Manifest } from "../model/types"

/** 按表单初始值提供密钥恢复操作，覆盖或导入后仍能沿用上次的值。 */
export function EnvFields({
  manifest,
  initial,
  values,
  keyErrors,
  onChange,
  busy,
  setBusy,
  setMessage,
  databaseError,
  firstMissing,
}: {
  manifest: Manifest
  initial: EnvValueInput[]
  values: EnvValueInput[]
  keyErrors: Map<number, string>
  onChange: (values: EnvValueInput[]) => void
  busy: boolean
  setBusy: (busy: boolean) => void
  setMessage: (message: string) => void
  databaseError?: string
  firstMissing?: number
}) {
  const prefix = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const [revealed, setRevealed] = useState<number | null>(null)
  // 还原整个表单后，新输入的密钥应重新默认隐藏。
  if (revealed !== null && !values[revealed]?.value) setRevealed(null)
  const declared = manifest.env ?? []
  const isStatic = !manifest.components.api
  // 空列表直接提供首行，未输入时不污染配置或阻塞无变量部署。
  const blank = { key: "", value: "", keep: false, secret: false }
  const rows = values.length ? values : [blank]
  const saved = new Set(
    initial.filter((item) => item.keep).map((item) => item.key)
  )

  /** 在浏览器内合并导入的变量，文件有错误时保留全部原输入。 */
  async function importEnv(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    setBusy(true)
    setMessage("")
    try {
      if (file.size > 65536) throw new Error(".env 文件不能超过 64 KiB")
      const { env, count } = readEnv(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer()
        ),
        values,
        manifest
      )
      setRevealed(null)
      onChange(env)
      toast.success("已导入 " + count + " 个变量")
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "导入失败，请重新选择文件"
      )
    } finally {
      setBusy(false)
    }
  }

  /** 新行放在列表末尾，焦点直接进入变量名。 */
  function addVariable() {
    setMessage("")
    onChange([...values, blank])
    requestAnimationFrame(() =>
      document.getElementById(prefix + "-key-" + values.length)?.focus()
    )
  }

  return (
    <section className="@container/env flex min-w-0 flex-col gap-3">
      {isStatic && (
        <p className="text-xs text-muted-foreground">
          静态应用的变量值会公开给浏览器，请勿填写密钥。
        </p>
      )}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-1 @sm/env:grid-cols-[min(34%,14rem)_minmax(0,1fr)] @sm/env:gap-3">
        <div className="flex items-center gap-1">
          <span className="hidden text-xs text-muted-foreground @sm/env:inline">
            变量名
          </span>
          {firstMissing !== undefined && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label="定位缺失项"
              title="定位缺失项"
              disabled={busy}
              onClick={() =>
                document
                  .getElementById(
                    prefix +
                      (values[firstMissing].key ? "-value-" : "-key-") +
                      firstMissing
                  )
                  ?.focus()
              }
            >
              <LocateFixedIcon aria-hidden="true" />
              <span className="hidden @sm/env:inline">定位缺失项</span>
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1">
          <span className="hidden text-xs text-muted-foreground @sm/env:inline">
            值
          </span>
          <div className="ml-auto flex items-center gap-1">
            <input
              ref={fileInput}
              hidden
              type="file"
              aria-label="选择 .env 文件"
              disabled={busy}
              onChange={importEnv}
            />
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              <UploadIcon aria-hidden="true" />
              导入 .env
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy || values.length >= MAX_ENV_VARIABLES}
              onClick={addVariable}
            >
              <PlusIcon aria-hidden="true" />
              新增变量
            </Button>
          </div>
        </div>
      </div>
      {rows.map((item, index) => {
        const decl = declared[index]
        const { key } = item
        const id = prefix + "-value-" + index
        const required = decl ? decl.required : true
        const secret = decl ? decl.secret : item.secret || key === DATABASE_URL
        const nameError = keyErrors.get(index)
        const valueError = key === DATABASE_URL ? databaseError : undefined
        const error = nameError ?? valueError
        const showError = Boolean(error && (key || item.value))
        const visible = secret && !!item.value && revealed === index
        const canRestore = secret && saved.has(key) && !item.keep

        /** 清单行只允许改值，自定义行可修改名称和存储方式。 */
        function change(patch: Partial<EnvValueInput>) {
          onChange(
            rows.map((row, i) => (i === index ? { ...row, ...patch } : row))
          )
        }

        return (
          <div
            key={index}
            className="grid min-w-0 items-center gap-1.5 @sm/env:grid-cols-[min(34%,14rem)_minmax(0,1fr)] @sm/env:gap-x-3"
          >
            {decl ? (
              <FieldLabel
                htmlFor={id}
                className="min-w-0 font-mono text-xs wrap-anywhere"
              >
                {secret && (
                  <LockIcon
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                <span>{key}</span>
                {secret && <span className="sr-only">密钥</span>}
              </FieldLabel>
            ) : (
              <Input
                id={prefix + "-key-" + index}
                aria-label={"变量名 " + (index + 1)}
                value={key}
                autoComplete="off"
                spellCheck={false}
                placeholder="KEY"
                maxLength={64}
                className="min-w-0 font-mono"
                disabled={busy}
                readOnly={item.keep}
                required={values.length > 0}
                aria-invalid={showError && !!nameError}
                aria-describedby={showError ? id + "-error" : undefined}
                onChange={(event) => {
                  const name = event.target.value
                  setRevealed(null)
                  change({
                    key: name,
                    secret: name === DATABASE_URL || item.secret,
                  })
                }}
              />
            )}
            <div className="flex min-w-0 items-center gap-1">
              <InputGroup>
                <InputGroupInput
                  id={id}
                  aria-label={decl ? undefined : key || "变量值 " + (index + 1)}
                  className="min-w-0 font-mono"
                  type={secret && !visible ? "password" : "text"}
                  value={item.value}
                  disabled={busy}
                  placeholder={
                    item.keep ? "••••••••" : required ? "必填" : "可选"
                  }
                  autoComplete={secret ? "new-password" : "off"}
                  spellCheck={false}
                  maxLength={8192}
                  required={required && !item.keep && values.length > 0}
                  aria-invalid={!!valueError}
                  aria-describedby={showError ? id + "-error" : undefined}
                  onChange={(event) =>
                    change({ value: event.target.value, keep: false })
                  }
                />
                {item.keep && (
                  <InputGroupAddon align="inline-end" className="text-xs">
                    沿用
                  </InputGroupAddon>
                )}
                {((!decl && !isStatic) ||
                  (secret && (item.value || canRestore))) && (
                  <InputGroupAddon align="inline-end">
                    {secret && item.value && (
                      <InputGroupButton
                        size="icon-xs"
                        disabled={busy}
                        aria-label={(visible ? "隐藏 " : "显示 ") + key}
                        onClick={() => setRevealed(visible ? null : index)}
                      >
                        {visible ? (
                          <EyeOffIcon aria-hidden="true" />
                        ) : (
                          <EyeIcon aria-hidden="true" />
                        )}
                      </InputGroupButton>
                    )}
                    {canRestore && (
                      <InputGroupButton
                        size="icon-xs"
                        disabled={busy}
                        aria-label={"恢复 " + key}
                        title="恢复原值"
                        onClick={() => change({ value: "", keep: true })}
                      >
                        <RotateCcwIcon aria-hidden="true" />
                      </InputGroupButton>
                    )}
                    {!decl && !isStatic && (
                      <InputGroupButton
                        size="icon-xs"
                        disabled={busy || item.keep || key === DATABASE_URL}
                        aria-label={"密钥 " + (key || index + 1)}
                        aria-pressed={!!secret}
                        title={secret ? "加密保存" : "设为密钥"}
                        onClick={() => {
                          setRevealed(null)
                          change({ secret: !secret })
                        }}
                      >
                        {secret ? (
                          <LockIcon aria-hidden="true" />
                        ) : (
                          <LockOpenIcon aria-hidden="true" />
                        )}
                      </InputGroupButton>
                    )}
                  </InputGroupAddon>
                )}
              </InputGroup>
              {!decl && values.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  aria-label={"删除变量 " + (key || index + 1)}
                  onClick={() => {
                    setRevealed(null)
                    onChange(values.filter((_, i) => i !== index))
                  }}
                >
                  <Trash2Icon aria-hidden="true" />
                </Button>
              )}
            </div>
            {showError && (
              <p
                id={id + "-error"}
                role="alert"
                className="text-xs text-destructive @sm/env:col-span-2"
              >
                {error}
              </p>
            )}
          </div>
        )
      })}
    </section>
  )
}
