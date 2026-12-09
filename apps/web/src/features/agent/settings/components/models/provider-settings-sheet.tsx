import { useId, useRef, useState, type CSSProperties } from "react"
import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { DeleteConfirm } from "@/features/workbench/components/dialogs"
import {
  SHEET_SHELL,
  SHEET_FOOTER,
} from "@/features/settings/components/sections/sheet-parts"
import { ProviderEditorFields } from "./provider-editor-fields"
import { ProviderIcon } from "./provider-icon"
import { ProviderModels } from "./provider-models"
import { useProviderWorkspace } from "../../hooks/use-provider-workspace"
import type { Provider } from "../../api/model-api"
import type { useProviderEditor } from "../../hooks/use-provider-editor"
import type { useModelServices } from "../../hooks/use-model-services"

export function ProviderSettingsSheet({
  open,
  provider,
  state,
  providerEditor,
  onClose,
}: {
  open: boolean
  provider?: Provider
  state: ReturnType<typeof useModelServices>
  providerEditor: ReturnType<typeof useProviderEditor>
  onClose: () => void
}) {
  const id = useId(),
    popup = useRef<HTMLDivElement>(null),
    [deleteOpen, setDeleteOpen] = useState(false)
  const workspace = useProviderWorkspace(state, providerEditor)
  const busy =
    workspace.saveAction.pending || providerEditor.deleteAction.pending
  const close = () => {
    if (!busy) {
      workspace.testAction.cancel()
      onClose()
    }
  }
  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(value) => {
          if (!value) close()
        }}
      >
        <SheetContent
          ref={popup}
          initialFocus={popup}
          side="right"
          showCloseButton={false}
          aria-describedby={undefined}
          className={SHEET_SHELL}
          style={{ "--sheet-width": "640px" } as CSSProperties}
          data-provider-settings-sheet
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <ProviderIcon
                presetId={providerEditor.providerDraft.presetId}
                className="size-5"
              />
              <SheetTitle className="truncate">
                {provider ? provider.name : "添加服务商"}
                {provider && <span className="sr-only">服务商设置</span>}
              </SheetTitle>
            </div>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="关闭服务商设置"
              disabled={busy}
              onClick={close}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </div>
          <form
            id={`${id}-form`}
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault()
              void workspace.save()
            }}
          >
            <ScrollArea className="min-h-0 flex-1">
              <fieldset
                disabled={busy}
                className="flex min-w-0 flex-col gap-6 px-5 py-5"
              >
                <ProviderEditorFields
                  state={{
                    ...providerEditor,
                    selectPreset: workspace.selectPreset,
                  }}
                  id={id}
                />
                <Separator />
                <ProviderModels
                  workspace={workspace}
                  state={state}
                  ready={
                    providerEditor.providerReady &&
                    !providerEditor.codexLogin.pending
                  }
                  canAdd={
                    providerEditor.providerDraft.authType !== "codex_oauth" ||
                    (providerEditor.providerReady &&
                      !providerEditor.codexLogin.pending)
                  }
                />
                {state.preferences.error && (
                  <div className="animate-in duration-200 fade-in-0 motion-reduce:duration-100">
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={state.preferences.reload}
                      >
                        重试
                      </Button>
                    </div>
                  </div>
                )}
              </fieldset>
            </ScrollArea>
            <div className={SHEET_FOOTER}>
              <div className="flex w-full items-center justify-between gap-2">
                <div>
                  {providerEditor.savedRecord && (
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={
                        busy ||
                        workspace.testAction.pending ||
                        providerEditor.codexLogin.pending ||
                        providerEditor.formAction.pending
                      }
                      onClick={() => {
                        providerEditor.clearDeleteError()
                        setDeleteOpen(true)
                      }}
                    >
                      删除
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={close}
                  >
                    取消
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      !workspace.valid ||
                      workspace.loading ||
                      Boolean(workspace.loadError) ||
                      busy ||
                      workspace.testAction.pending ||
                      providerEditor.codexLogin.pending ||
                      providerEditor.formAction.pending ||
                      providerEditor.detailAction.pending
                    }
                  >
                    {busy && <Spinner aria-hidden="true" />}
                    {workspace.saveAction.pending
                      ? "验证并保存中"
                      : workspace.needsValidation
                        ? "保存并验证"
                        : "保存"}
                  </Button>
                </div>
              </div>
            </div>
          </form>
        </SheetContent>
      </Sheet>
      <DeleteConfirm
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="删除服务商"
        description={`确定删除「${providerEditor.savedRecord?.name ?? ""}」及其所有模型？关联的默认模型设置也会清除，删除后无法恢复。`}
        onConfirm={providerEditor.remove}
        error={providerEditor.deleteError}
        onReload={() => void providerEditor.reloadForDeletion()}
        reloading={providerEditor.detailAction.pending}
      />
    </>
  )
}
