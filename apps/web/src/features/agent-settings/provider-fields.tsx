import { useRef, useState } from "react"
import { EyeIcon, EyeOffIcon, KeyRoundIcon, LinkIcon } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { PROTOCOLS } from "./preview-client"
import { ProviderIcon } from "./provider-icon"
import { PROVIDER_PRESETS } from "./provider-presets"
import type { useModelServices } from "./use-model-services"

export function ProviderFields({
  state,
  id,
}: {
  state: Pick<
    ReturnType<typeof useModelServices>,
    | "providerDraft"
    | "providerReady"
    | "providerReason"
    | "formAction"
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

  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-preset`}>服务商</FieldLabel>
        <Select
          items={PROVIDER_PRESETS.map((preset) => ({
            value: preset.id,
            label: preset.name,
          }))}
          value={draft.presetId}
          onOpenChange={(open) => {
            if (open) focusKey.current = false
          }}
          onValueChange={(value) => {
            const preset = PROVIDER_PRESETS.find((entry) => entry.id === value)
            if (!preset) return
            state.selectPreset(preset.id)
            setShowKey(false)
            focusKey.current = true
          }}
        >
          <SelectTrigger id={`${id}-preset`} className="w-full">
            <ProviderIcon presetId={draft.presetId} />
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            side="bottom"
            align="start"
            alignItemWithTrigger={false}
            finalFocus={() => (focusKey.current ? keyInput.current : true)}
          >
            <SelectGroup>
              {PROVIDER_PRESETS.map((preset) => (
                <SelectItem key={preset.id} value={preset.id}>
                  <ProviderIcon presetId={preset.id} />
                  {preset.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-name`}>名称</FieldLabel>
        <InputGroup>
          <InputGroupAddon>
            <ProviderIcon presetId={draft.presetId} />
          </InputGroupAddon>
          <InputGroupInput
            id={`${id}-name`}
            value={draft.name}
            onChange={(event) =>
              state.updateProvider("name", event.target.value)
            }
            placeholder="输入服务商名称"
            maxLength={100}
            required
          />
        </InputGroup>
      </Field>
      <AnimatePresence initial={false}>
        {draft.presetId === "custom" && (
          <motion.div
            key="protocol"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={
              reducedMotion
                ? { duration: 0.15 }
                : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
            }
          >
            <Field>
              <FieldLabel htmlFor={`${id}-protocol`}>接口协议</FieldLabel>
              <Select
                items={PROTOCOLS}
                value={draft.protocol}
                onValueChange={(value) => {
                  if (typeof value === "string")
                    state.updateProvider("protocol", value)
                }}
              >
                <SelectTrigger id={`${id}-protocol`} className="w-full">
                  <SelectValue placeholder="选择接口协议" />
                </SelectTrigger>
                <SelectContent
                  side="bottom"
                  align="start"
                  alignItemWithTrigger={false}
                >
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
          </motion.div>
        )}
      </AnimatePresence>
      <Field>
        <FieldLabel htmlFor={`${id}-url`}>Base URL</FieldLabel>
        <InputGroup>
          <InputGroupAddon>
            <LinkIcon aria-hidden="true" className="size-5" />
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
              <KeyRoundIcon aria-hidden="true" className="size-5" />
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
              placeholder="输入 API Key"
              maxLength={4096}
              required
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
            aria-describedby={state.providerReason ? `${id}-reason` : undefined}
            onClick={() => void state.testCurrent()}
          >
            {state.formAction.pending && <Spinner aria-label="正在测试" />}
            测试连接
          </Button>
        </div>
      </Field>
    </>
  )
}
