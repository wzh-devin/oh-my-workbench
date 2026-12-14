import { useId, useState } from "react"
import { BoxIcon, PlusIcon, StarIcon, Trash2Icon } from "lucide-react"
import { Badge } from "@/components/reui/badge"
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { ModelCatalogDialog } from "./model-catalog-dialog"
import { ModelTestFields } from "./model-test-fields"
import type { useProviderWorkspace } from "../../hooks/use-provider-workspace"
import type { useModelServices } from "../../hooks/use-model-services"

type Workspace = ReturnType<typeof useProviderWorkspace>
const labels: Record<string, string> = {
  ready: "测试通过",
  disabled: "已停用",
  failed: "测试失败",
  incomplete: "配置不完整",
  needs_retest: "需重新测试",
  unverified: "未测试",
}
/** Token limits stored in the model config; an empty field inherits the provider default at chat time. */
const limitFields = [
  { key: "context", label: "上下文窗口（token）" },
  { key: "output", label: "最大输出（token）" },
] as const

export function ProviderModels({
  workspace,
  state,
  ready,
  canAdd,
}: {
  workspace: Workspace
  state: ReturnType<typeof useModelServices>
  ready: boolean
  canAdd: boolean
}) {
  const id = useId(),
    [picker, setPicker] = useState(false),
    [pickerSession, setPickerSession] = useState(0)
  const busy = workspace.saveAction.pending
  const inherited = workspace.provider.config.modelLimits as
    | Record<string, number | null>
    | undefined
  return (
    <section aria-label="模型配置" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">模型</h3>
          {workspace.rows.length > 0 && (
            <Badge variant="outline" className="tabular-nums">
              {workspace.rows.length}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              !ready ||
              busy ||
              workspace.loading ||
              Boolean(workspace.loadError)
            }
            onClick={() => {
              setPickerSession((value) => value + 1)
              setPicker(true)
            }}
          >
            获取模型列表
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={
              !canAdd ||
              busy ||
              workspace.rows.length >= 50 ||
              workspace.loading
            }
            onClick={workspace.addManual}
          >
            <PlusIcon aria-hidden="true" />
            添加模型
          </Button>
        </div>
      </div>
      {workspace.loadError ? (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={workspace.reload}
          >
            重试
          </Button>
        </div>
      ) : workspace.loading ? (
        <div
          role="status"
          aria-label="正在读取模型"
          className="flex flex-col gap-2"
        >
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : workspace.rows.length ? (
        <Accordion
          value={workspace.expanded}
          onValueChange={(values) => workspace.setExpanded(values as string[])}
        >
          {workspace.rows.map((row) => {
            const current = row.testedFor === workspace.fingerprint(row),
              results = current ? row.results : [],
              error = current ? row.error : ""
            const generation = results.find(
              (check) => check.name === "generation"
            )
            const testing =
              workspace.testAction.pending && workspace.activeTest === row.key
            const isDefault = Boolean(
              row.original &&
                state.preferences.defaultModelId === row.original.id
            )
            const status = testing
              ? "测试中"
              : generation?.status === "passed"
                ? "测试通过"
                : generation?.status === "failed"
                  ? "测试失败"
                  : error
                    ? "测试失败"
                    : row.original &&
                        (workspace.connectionChanged ||
                          workspace.requiresAccountValidation(row) ||
                          row.input.modelId !== row.original.modelId)
                      ? "需重新测试"
                      : row.original
                        ? labels[row.original.status]
                        : "未测试"
            const valid = Boolean(
              ready &&
              row.input.name.trim() &&
              row.input.modelId &&
              !/\s/.test(row.input.modelId) &&
              (!workspace.testAction.pending || testing)
            )
            return (
              <AccordionItem key={row.key} value={row.key}>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                  <AccordionTrigger
                    disabled={busy}
                    className="min-w-0 items-center gap-2"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {row.input.name || row.input.modelId || "新模型"}
                    </span>
                    {isDefault && <Badge variant="outline">默认</Badge>}
                    <Badge
                      variant={
                        status === "测试通过"
                          ? "success-light"
                          : status === "测试失败"
                            ? "destructive-light"
                            : status === "测试中"
                              ? "primary-light"
                              : "outline"
                      }
                    >
                      {status}
                    </Badge>
                  </AccordionTrigger>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`移除 ${row.input.name || row.input.modelId || "新模型"}`}
                    onClick={() => workspace.remove(row)}
                  >
                    <Trash2Icon aria-hidden="true" />
                  </Button>
                </div>
                <AccordionContent>
                  <div className="flex flex-col gap-4 pt-1">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor={`${id}-${row.key}-model`}>
                          模型 ID
                        </FieldLabel>
                        <Input
                          id={`${id}-${row.key}-model`}
                          placeholder="输入供应商模型 ID"
                          value={row.input.modelId}
                          required
                          maxLength={255}
                          disabled={busy}
                          onChange={(event) =>
                            workspace.update(row.key, {
                              modelId: event.target.value,
                              ...(!row.original &&
                              row.input.name === row.input.modelId
                                ? { name: event.target.value }
                                : {}),
                            })
                          }
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`${id}-${row.key}-name`}>
                          显示名称
                        </FieldLabel>
                        <Input
                          id={`${id}-${row.key}-name`}
                          placeholder="输入模型显示名称"
                          value={row.input.name}
                          required
                          maxLength={100}
                          disabled={busy}
                          onChange={(event) =>
                            workspace.update(row.key, {
                              name: event.target.value,
                            })
                          }
                        />
                      </Field>
                      {limitFields.map(({ key, label }) => {
                        const limits = row.input.config?.limits as
                          | Record<string, unknown>
                          | undefined
                        const value = limits?.[key]
                        return (
                          <Field key={key}>
                            <FieldLabel htmlFor={`${id}-${row.key}-${key}`}>
                              {label}
                            </FieldLabel>
                            <Input
                              id={`${id}-${row.key}-${key}`}
                              type="number"
                              inputMode="numeric"
                              min={1}
                              step={1}
                              placeholder={
                                inherited?.[key]
                                  ? `默认 ${inherited[key].toLocaleString()}`
                                  : "未设置"
                              }
                              className="tabular-nums"
                              value={typeof value === "number" ? value : ""}
                              disabled={busy}
                              onChange={(event) =>
                                workspace.update(row.key, {
                                  // null removes the key in the backend's JSON merge.
                                  config: {
                                    ...row.input.config,
                                    limits: {
                                      ...limits,
                                      [key]: event.target.value
                                        ? Number(event.target.value)
                                        : null,
                                    },
                                  },
                                })
                              }
                            />
                          </Field>
                        )
                      })}
                    </div>
                    <ModelTestFields
                      id={`${id}-${row.key}`}
                      state={{
                        modelChecks: row.input.checks,
                        modelReady: valid,
                        testResults: results,
                        modelTestError: error,
                        formAction: {
                          ...workspace.testAction,
                          pending: testing,
                        },
                        saveAction: workspace.saveAction,
                        toggleModelCheck: (check, checked) =>
                          workspace.update(row.key, {
                            checks: checked
                              ? [
                                  ...row.input.checks.filter(
                                    (value) => value !== check
                                  ),
                                  check,
                                ]
                              : row.input.checks.filter(
                                  (value) => value !== check
                                ),
                          }),
                        testCurrent: () => workspace.test(row),
                        cancelModelTest: workspace.testAction.cancel,
                      }}
                    />
                    {row.original && (
                      <div className="flex items-center justify-between gap-2">
                        {isDefault ? (
                          <Badge variant="outline">
                            <StarIcon aria-hidden="true" />
                            当前默认模型
                          </Badge>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={
                              busy ||
                              state.preferences.loading ||
                              state.preferences.pending ||
                              Boolean(state.preferences.error)
                            }
                            onClick={() =>
                              void state.preferences.select(row.original!.id)
                            }
                          >
                            <StarIcon aria-hidden="true" />
                            设为默认模型
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </AccordionContent>
              </AccordionItem>
            )
          })}
        </Accordion>
      ) : (
        <Item variant="muted" size="sm">
          <ItemMedia variant="icon">
            <BoxIcon aria-hidden="true" className="text-muted-foreground" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>暂无模型</ItemTitle>
            <ItemDescription>
              {canAdd
                ? "从服务商获取模型列表，或手动添加模型"
                : "完成上方授权后即可获取或添加模型"}
            </ItemDescription>
          </ItemContent>
        </Item>
      )}
      <ModelCatalogDialog
        key={pickerSession}
        open={picker}
        onOpenChange={setPicker}
        provider={workspace.provider}
        added={workspace.rows.map((row) => row.input.modelId)}
        onConfirm={workspace.applyCatalogSelection}
      />
    </section>
  )
}
