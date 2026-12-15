import { useRef, useState } from "react"
import { EyeIcon, EyeOffIcon, KeyRoundIcon, LinkIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { CodexLoginField } from "./codex-login-field"
import { ProviderIcon } from "./provider-icon"
import {
  PROTOCOLS,
  PROVIDER_PRESETS,
  type ProviderPresetId,
} from "../../model/provider-presets"
import type { useProviderEditor } from "../../hooks/use-provider-editor"

/** 新建时用网格快速选择服务商，编辑时保持紧凑表单；连接与鉴权统一垂直对齐。 */
export function ProviderFields({
  state,
  id,
}: {
  state: Pick<
    ReturnType<typeof useProviderEditor>,
    | "providerDraft"
    | "providerReady"
    | "formAction"
    | "codexLogin"
    | "connectCodex"
    | "selectPreset"
    | "updateProvider"
    | "testCurrent"
  >
  id: string
}) {
  const [showKey, setShowKey] = useState(false)
  const keyInput = useRef<HTMLInputElement>(null)
  const focusKey = useRef(false)
  const reducedMotion = useReducedMotion()
  const draft = state.providerDraft
  const editing = Boolean(draft.id)
  const codex = draft.authType === "codex_oauth"
  const custom = draft.presetId === "custom"
  const reveal = reducedMotion
    ? { duration: 0.15 }
    : { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const }

  const handlePresetChange = (value: unknown) => {
    const preset = PROVIDER_PRESETS.find((entry) => entry.id === value)
    if (!preset) return
    state.selectPreset(preset.id as ProviderPresetId)
    setShowKey(false)
    focusKey.current = preset.id !== "codex"
  }

  const nameField = (
    <Field>
      <FieldLabel htmlFor={`${id}-name`}>名称</FieldLabel>
      <Input
        id={`${id}-name`}
        value={draft.name}
        onChange={(event) => state.updateProvider("name", event.target.value)}
        placeholder="输入服务商名称"
        maxLength={100}
        disabled={state.codexLogin.pending}
        required
      />
    </Field>
  )

  const protocolField = (
    <Field>
      <FieldLabel htmlFor={`${id}-protocol`}>接口协议</FieldLabel>
      <Select
        items={PROTOCOLS}
        value={draft.protocol}
        onValueChange={(value) => {
          if (typeof value === "string") state.updateProvider("protocol", value)
        }}
      >
        <SelectTrigger id={`${id}-protocol`} className="w-full">
          <SelectValue placeholder="选择接口协议" />
        </SelectTrigger>
        <SelectContent side="bottom" align="start" alignItemWithTrigger={false}>
          <SelectGroup>
            {PROTOCOLS.map((protocol) => (
              <SelectItem key={protocol.value} value={protocol.value}>
                {protocol.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )

  return (
    <FieldGroup className="gap-5">
      {!editing ? (
        <Field aria-labelledby={`${id}-preset-title`}>
          <FieldTitle id={`${id}-preset-title`}>选择服务商</FieldTitle>
          <RadioGroup
            value={draft.presetId}
            disabled={state.codexLogin.pending}
            onValueChange={handlePresetChange}
            className="grid-cols-2 sm:grid-cols-4"
          >
            {PROVIDER_PRESETS.map((preset) => (
              <FieldLabel
                key={preset.id}
                htmlFor={`${id}-preset-${preset.id}`}
                className="cursor-pointer transition-colors"
              >
                <Field
                  orientation="horizontal"
                  className="items-center gap-1.5"
                >
                  <ProviderIcon presetId={preset.id} className="size-4" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {preset.name}
                  </span>
                  <RadioGroupItem
                    id={`${id}-preset-${preset.id}`}
                    value={preset.id}
                    className="sr-only"
                  />
                </Field>
              </FieldLabel>
            ))}
          </RadioGroup>
        </Field>
      ) : null}

      <div
        className={
          editing || custom
            ? "grid grid-cols-1 gap-3 sm:grid-cols-2"
            : "flex flex-col gap-3"
        }
      >
        {nameField}
        {editing ? (
          <Field>
            <FieldLabel htmlFor={`${id}-preset`}>服务商</FieldLabel>
            <Select
              items={PROVIDER_PRESETS.map((preset) => ({
                value: preset.id,
                label: preset.name,
              }))}
              value={draft.presetId}
              disabled={state.codexLogin.pending || codex}
              onOpenChange={(open) => {
                if (open) focusKey.current = false
              }}
              onValueChange={handlePresetChange}
            >
              <SelectTrigger id={`${id}-preset`} className="w-full">
                <ProviderIcon presetId={draft.presetId} className="size-4" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                side="bottom"
                align="start"
                alignItemWithTrigger={false}
                finalFocus={() =>
                  focusKey.current ? (keyInput.current ?? true) : true
                }
              >
                <SelectGroup>
                  {PROVIDER_PRESETS.map((preset) => (
                    <SelectItem
                      key={preset.id}
                      value={preset.id}
                      disabled={preset.id === "codex"}
                    >
                      <ProviderIcon presetId={preset.id} className="size-4" />
                      {preset.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        ) : custom ? (
          protocolField
        ) : null}
      </div>

      {editing && (
        <AnimatePresence initial={false}>
          {custom && (
            <motion.div
              key="protocol"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={reveal}
            >
              {protocolField}
            </motion.div>
          )}
        </AnimatePresence>
      )}

      <AnimatePresence initial={false} mode="wait">
        <motion.div
          key={codex ? "codex" : "api-key"}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
          transition={reveal}
          className="flex min-w-0 flex-col gap-4"
        >
          {codex ? (
            <CodexLoginField state={state} id={id} />
          ) : (
            <>
              <Field>
                <FieldLabel htmlFor={`${id}-url`}>Base URL</FieldLabel>
                <InputGroup>
                  <InputGroupAddon>
                    <LinkIcon aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    id={`${id}-url`}
                    type="url"
                    value={draft.baseUrl}
                    onChange={(event) =>
                      state.updateProvider("baseUrl", event.target.value)
                    }
                    placeholder="https://api.example.com/v1"
                    maxLength={2048}
                    required
                  />
                </InputGroup>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id}-key`}>API Key</FieldLabel>
                <div className="flex min-w-0 items-center gap-2">
                  <InputGroup className="min-w-0 flex-1">
                    <InputGroupAddon>
                      <KeyRoundIcon aria-hidden="true" />
                    </InputGroupAddon>
                    <InputGroupInput
                      ref={keyInput}
                      id={`${id}-key`}
                      type={showKey ? "text" : "password"}
                      autoComplete="new-password"
                      value={draft.apiKey}
                      onChange={(event) =>
                        state.updateProvider("apiKey", event.target.value)
                      }
                      placeholder={
                        editing && draft.credentialConfigured
                          ? "留空保留现有密钥"
                          : "输入 API Key"
                      }
                      maxLength={4096}
                      required={
                        draft.authType === "api_key" &&
                        !draft.credentialConfigured
                      }
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton
                        size="icon-xs"
                        aria-label={showKey ? "隐藏密钥" : "显示密钥"}
                        aria-pressed={showKey}
                        onClick={() => setShowKey((visible) => !visible)}
                      >
                        {showKey ? (
                          <EyeOffIcon aria-hidden="true" />
                        ) : (
                          <EyeIcon aria-hidden="true" />
                        )}
                      </InputGroupButton>
                    </InputGroupAddon>
                  </InputGroup>
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0"
                    disabled={!state.providerReady || state.formAction.pending}
                    onClick={() => void state.testCurrent()}
                  >
                    {state.formAction.pending && (
                      <Spinner aria-label="正在测试" />
                    )}
                    测试连接
                  </Button>
                </div>
              </Field>
            </>
          )}
        </motion.div>
      </AnimatePresence>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(
          [
            ["contextLimit", "默认上下文窗口（token）"],
            ["outputLimit", "默认最大输出（token）"],
          ] as const
        ).map(([key, label]) => {
          const value = draft[key].trim()
          const invalid =
            Boolean(value) &&
            (!Number.isSafeInteger(Number(value)) ||
              Number(value) <= 0 ||
              (key === "outputLimit" &&
                Boolean(draft.contextLimit.trim()) &&
                Number(value) > Number(draft.contextLimit)))
          return (
            <Field key={key} data-invalid={invalid || undefined}>
              <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
              <Input
                id={`${id}-${key}`}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                placeholder="未设置"
                className="tabular-nums"
                value={draft[key]}
                aria-invalid={invalid || undefined}
                onChange={(event) =>
                  state.updateProvider(key, event.target.value)
                }
              />
            </Field>
          )
        })}
      </div>
    </FieldGroup>
  )
}
