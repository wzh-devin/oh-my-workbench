/**
 * Preview: a sample of what one tool returned, as calls or as its fields.
 * Personal data stays masked until the reader unmasks it; New sample draws
 * another set from the tool's recent calls.
 */
import { ViewModeTransition } from "@workbench/ui/view-mode-transition"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

import { type AgentRecord } from "../model/data"
import { TOAST_ERROR_ICON, TOAST_SUCCESS_ICON, UI_ICONS } from "./icons"
import {
  COLUMN_TYPES,
  formatClock,
  formatCount,
  formatSample,
  maskSample,
  plural,
  PREVIEW_ROWS,
  REFERENCE_MS,
  sampleGapOf,
  sampleRows,
  TOOL_KINDS,
  type AgentDetails,
  type AgentTool,
  type ColumnSpec,
  type SampleRow,
} from "../model/sheet-data"
import { ColumnTypeGlyph } from "./value-faces"

type View = "rows" | "schema"

const VIEW_OPTIONS: { value: View; label: string }[] = [
  { value: "rows", label: "Calls" },
  { value: "schema", label: "Fields" },
]

const RESAMPLE_MS = 600

function copySample(tool: AgentTool, rows: SampleRow[]) {
  const failed = () =>
    toast.error("Copy failed", {
      icon: TOAST_ERROR_ICON,
      description: "Clipboard access was blocked.",
      closeButton: true,
    })
  // Clipboard access can be refused (an iframe, an insecure origin), so both paths answer.
  if (!navigator.clipboard) {
    failed()
    return
  }
  navigator.clipboard.writeText(JSON.stringify(rows, null, 2)).then(
    () =>
      toast.success("Sample copied", {
        icon: TOAST_SUCCESS_ICON,
        description: `${plural(rows.length, "call")} from ${tool.key} as JSON.`,
        closeButton: true,
      }),
    failed
  )
}

/** One sample value, masked while personal data stays hidden. */
function SampleCell({
  spec,
  row,
  masked,
}: {
  spec: ColumnSpec
  row: SampleRow
  masked: boolean
}) {
  const value = row[spec.name]
  const text = formatSample(spec, value, row)
  if (spec.pii && masked) {
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground [&_svg:not([class*=size-])]:size-3">
        {UI_ICONS.lock}
        {maskSample(text)}
      </span>
    )
  }
  return (
    <span
      className={cn(
        (value === null || spec.type === "boolean") && "text-muted-foreground"
      )}
    >
      {text}
    </span>
  )
}

function ToolPicker({
  tools,
  value,
  onChange,
}: {
  tools: AgentTool[]
  value: AgentTool
  onChange: (id: string) => void
}) {
  const items = tools.map((tool) => ({ value: tool.id, label: tool.key }))
  return (
    <Select
      value={value.id}
      items={items}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next)
      }}
    >
      <SelectTrigger className="w-full" aria-label="Tool to preview">
        <SelectValue>
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex shrink-0 text-muted-foreground">
              {TOOL_KINDS[value.kind].icon}
            </span>
            <span className="truncate font-mono">{value.key}</span>
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        <SelectGroup>
          {tools.map((tool) => (
            <SelectItem key={tool.id} value={tool.id}>
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex shrink-0 text-muted-foreground">
                  {TOOL_KINDS[tool.kind].icon}
                </span>
                <span className="truncate font-mono">{tool.key}</span>
                {tool.enabled ? null : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    Off
                  </span>
                )}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

function RowsTable({
  tool,
  rows,
  masked,
  loading,
}: {
  tool: AgentTool
  rows: SampleRow[]
  masked: boolean
  loading: boolean
}) {
  return (
    <Table className="text-xs">
      <TableHeader>
        <TableRow>
          {tool.columns.map((spec) => (
            <TableHead key={spec.name} className="ps-3 first:ps-4 last:pe-4">
              <span className="flex items-center gap-1.5 font-mono font-medium">
                <ColumnTypeGlyph type={spec.type} />
                {spec.name}
                {spec.pii ? (
                  <span className="flex text-muted-foreground [&_svg:not([class*=size-])]:size-3">
                    {UI_ICONS.lock}
                  </span>
                ) : null}
              </span>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, index) => (
          <TableRow key={index}>
            {tool.columns.map((spec) => (
              <TableCell
                key={spec.name}
                className={cn(
                  "ps-3 font-mono whitespace-nowrap tabular-nums first:ps-4 last:pe-4",
                  (spec.type === "money" || spec.type === "number") &&
                    "text-right"
                )}
              >
                {loading ? (
                  <Skeleton className="h-3.5 w-20" />
                ) : (
                  <SampleCell spec={spec} row={row} masked={masked} />
                )}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function SchemaTable({
  tool,
  first,
  masked,
}: {
  tool: AgentTool
  first: SampleRow | undefined
  masked: boolean
}) {
  return (
    <Table className="text-xs">
      <TableHeader>
        <TableRow>
          <TableHead className="ps-4">Field</TableHead>
          <TableHead>Type</TableHead>
          <TableHead className="pe-4">Sample</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tool.columns.map((spec) => (
          <TableRow key={spec.name}>
            <TableCell className="ps-4">
              <span className="flex items-center gap-1.5">
                <span className="font-mono font-medium">{spec.name}</span>
                {spec.key ? <Badge variant="outline">Key</Badge> : null}
                {spec.pii ? <Badge variant="outline">PII</Badge> : null}
              </span>
            </TableCell>
            <TableCell>
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <ColumnTypeGlyph type={spec.type} />
                {COLUMN_TYPES[spec.type].label}
              </span>
            </TableCell>
            <TableCell className="max-w-48 truncate pe-4 font-mono text-muted-foreground">
              {!first ? (
                "Not called yet"
              ) : (
                <SampleCell spec={spec} row={first} masked={masked} />
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

/** Switch sample views without resetting the mask or drawing another sample. */
function ToolPreview({
  agent,
  details,
  tool,
  onEnable,
  onRetry,
}: {
  agent: AgentRecord
  details: AgentDetails
  tool: AgentTool
  onEnable: (tool: AgentTool) => void
  onRetry: () => void
}) {
  const [view, setView] = useState<View>("rows")
  const [masked, setMasked] = useState(true)
  const [draw, setDraw] = useState(0)
  const [resampling, setResampling] = useState(false)
  const gap = sampleGapOf(agent, tool)
  const rows = useMemo(() => sampleRows(tool, gap, draw), [tool, gap, draw])
  const hasPii = tool.columns.some((column) => column.pii)
  const lastSession = details.sessions.find(
    (session) => session.outcome !== "failed"
  )
  // A new tool has never been called, as the Tools tab says, so its sample
  // is an example; a called one counts 28 days, never fewer than it shows.
  const called = !tool.added
  const calls = called
    ? Math.max(PREVIEW_ROWS, Math.round(agent.sessions * tool.callsPerSession))
    : 0

  useEffect(() => {
    if (!resampling) return
    const timer = window.setTimeout(() => {
      setDraw((current) => current + 1)
      setResampling(false)
    }, RESAMPLE_MS)
    return () => window.clearTimeout(timer)
  }, [resampling])

  return (
    <>
      {!tool.enabled ? (
        <Alert variant="info">
          {UI_ICONS.pause}
          <AlertTitle>Tool Off</AlertTitle>
          <AlertAction>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onEnable(tool)}
            >
              Turn On
            </Button>
          </AlertAction>
          <AlertDescription>
            {called
              ? "The agent cannot call it. This is what it returned on its last call."
              : "The agent cannot call it, and it has not been called yet."}
          </AlertDescription>
        </Alert>
      ) : tool.failure ? (
        <Alert variant="warning">
          {UI_ICONS.alert}
          <AlertTitle>Failed Last Session</AlertTitle>
          <AlertAction>
            <Button type="button" size="xs" variant="outline" onClick={onRetry}>
              Retry
            </Button>
          </AlertAction>
          <AlertDescription>
            {tool.failure}. The sample is from the last good call.
          </AlertDescription>
        </Alert>
      ) : null}

      <Card className="min-w-0 gap-0 py-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <ToggleGroup
            multiple={false}
            value={[view]}
            onValueChange={(value: string[]) => {
              const next = VIEW_OPTIONS.find((item) => item.value === value[0])
              if (next) setView(next.value)
            }}
            variant="outline"
            size="sm"
            spacing={0}
            aria-label="Preview as"
          >
            {VIEW_OPTIONS.map((item) => (
              <ToggleGroupItem
                key={item.value}
                value={item.value}
                className="text-muted-foreground data-pressed:text-foreground"
              >
                {item.value === "rows" ? UI_ICONS.rows : UI_ICONS.columns}
                {item.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="flex items-center gap-3">
            {hasPii ? (
              <div className="flex items-center gap-2">
                <Switch
                  id="agent-sheet-mask"
                  size="sm"
                  checked={masked}
                  onCheckedChange={setMasked}
                />
                <Label
                  htmlFor="agent-sheet-mask"
                  className="text-xs leading-none"
                >
                  Mask PII
                </Label>
              </div>
            ) : null}
            <div className="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Copy the sample as JSON"
                      onClick={() => copySample(tool, rows)}
                    />
                  }
                >
                  {UI_ICONS.code}
                </TooltipTrigger>
                <TooltipContent>Copy JSON</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Draw a new sample"
                      disabled={resampling}
                      onClick={() => setResampling(true)}
                    />
                  }
                >
                  {UI_ICONS.sync}
                </TooltipTrigger>
                <TooltipContent>New sample</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
        <CardContent className="p-0">
          <ViewModeTransition value={view}>
            {view === "rows" ? (
              <RowsTable
                tool={tool}
                rows={rows}
                masked={masked}
                loading={resampling}
              />
            ) : (
              <SchemaTable tool={tool} first={rows[0]} masked={masked} />
            )}
          </ViewModeTransition>
        </CardContent>
        <CardFooter className="flex-row flex-wrap items-center gap-x-2 gap-y-1 border-t px-4 py-2">
          <p
            aria-live="polite"
            className="text-xs text-muted-foreground tabular-nums"
          >
            {view === "rows"
              ? called
                ? `${PREVIEW_ROWS} of ${formatCount(calls)} calls, sampled ${formatClock(REFERENCE_MS)} UTC`
                : `${PREVIEW_ROWS} example calls, not called yet`
              : `${plural(tool.columns.length, "field")}${!called ? ", not called yet" : lastSession ? `, from ${lastSession.id}` : ""}`}
          </p>
          {hasPii && !masked ? (
            <p className="text-xs text-warning">
              Unmasked reads are logged to the audit trail.
            </p>
          ) : null}
        </CardFooter>
      </Card>
    </>
  )
}

export function PreviewTab({
  agent,
  details,
  toolId,
  onToolChange,
  onEnable,
  onRetry,
  onRun,
}: {
  agent: AgentRecord
  details: AgentDetails
  toolId: string | null
  onToolChange: (id: string) => void
  onEnable: (tool: AgentTool) => void
  onRetry: () => void
  onRun: () => void
}) {
  const tool =
    details.tools.find((item) => item.id === toolId) ??
    details.tools.find((item) => item.enabled) ??
    details.tools[0]

  if (!tool) {
    return (
      <Empty className="py-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">{UI_ICONS.tool}</EmptyMedia>
          <EmptyTitle>No Tools Yet</EmptyTitle>
          <EmptyDescription>
            Add tools in the Builder to preview what they return.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <>
      <ToolPicker tools={details.tools} value={tool} onChange={onToolChange} />
      {details.sessions.length === 0 ? (
        <Empty className="border py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">{UI_ICONS.rows}</EmptyMedia>
            <EmptyTitle>No Output Yet</EmptyTitle>
            <EmptyDescription>
              Run a test session to sample what each tool returns.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              type="button"
              variant="outline"
              disabled={agent.status === "Paused"}
              onClick={onRun}
            >
              {UI_ICONS.sync}
              Run Test
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ToolPreview
          key={tool.id}
          agent={agent}
          details={details}
          tool={tool}
          onEnable={onEnable}
          onRetry={onRetry}
        />
      )}
    </>
  )
}
