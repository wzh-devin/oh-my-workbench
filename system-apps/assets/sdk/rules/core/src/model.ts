import { z } from "zod"

const ruleTypeSchema = z.enum([
  "boolean",
  "string",
  "number",
  "date",
  "timestamp",
  "boolean[]",
  "string[]",
  "number[]",
  "date[]",
])
export type RuleType = z.infer<typeof ruleTypeSchema>

export const FILTER_OPERATOR = {
  EQ: "eq",
  NE: "ne",
  LT: "lt",
  LTE: "lte",
  GT: "gt",
  GTE: "gte",
  CONTAINS: "contains",
  IS_EMPTY: "is_empty",
  IS_NULL: "is_null",
  HAS_ANY: "has_any",
  HAS_ALL: "has_all",
} as const
export type FilterOperation =
  (typeof FILTER_OPERATOR)[keyof typeof FILTER_OPERATOR]

export const filterConfigSchema = z.strictObject({
  fields: z.record(
    z.string(),
    z.strictObject({
      type: ruleTypeSchema,
      editor: z
        .strictObject({
          label: z.string().min(1),
          type: z.enum(["text", "number", "select", "boolean"]),
          placeholder: z.string().optional(),
          options: z
            .array(z.strictObject({ value: z.string(), label: z.string() }))
            .optional(),
          operatorLabels: z.record(z.string(), z.string()).optional(),
          hiddenOperators: z.array(z.enum(FILTER_OPERATOR)).optional(),
        })
        .optional(),
      operators: z.array(z.enum(FILTER_OPERATOR)).min(1),
    })
  ),
  context: z.record(z.string(), ruleTypeSchema),
  limits: z.strictObject({
    maxDepth: z.int().positive().max(128),
    maxNodes: z.int().positive(),
    maxRuleBytes: z.int().positive(),
    maxArrayLength: z.int().positive(),
    maxStringBytes: z.int().positive(),
  }),
})

export type RuleValue =
  boolean | string | number | null | (boolean | string | number)[]
export type Operand =
  | { kind: "fact" | "context"; path: string }
  | { kind: "constant"; value: RuleValue; type?: RuleType }
export type RuleNode =
  | { kind: "constant"; value: boolean }
  | { kind: "all"; children: RuleNode[] }
  | { kind: "any"; children: RuleNode[] }
  | { kind: "not"; child: RuleNode }
  | { kind: "condition"; op: string; args: Operand[] }
export type RuleDocument = { schemaVersion: 1; root: RuleNode }
export type RuleSchema = {
  facts: Record<string, RuleType>
  context: Record<string, RuleType>
  operators?: Record<string, readonly string[]>
}

const scalar = z.union([
  z.boolean(),
  z.string().max(200),
  z.number().refine(Number.isSafeInteger),
])
const operandSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fact"), path: z.string() }).strict(),
  z.object({ kind: z.literal("context"), path: z.string() }).strict(),
  z
    .object({
      kind: z.literal("constant"),
      value: z.union([scalar, z.null(), z.array(scalar)]),
      type: ruleTypeSchema.optional(),
    })
    .strict(),
])
const nodeSchema: z.ZodType<RuleNode> = z.lazy(() =>
  z.union([
    z.object({ kind: z.literal("constant"), value: z.boolean() }).strict(),
    z
      .object({
        kind: z.literal("all"),
        children: z.array(nodeSchema).min(1),
      })
      .strict(),
    z
      .object({
        kind: z.literal("any"),
        children: z.array(nodeSchema).min(1),
      })
      .strict(),
    z.object({ kind: z.literal("not"), child: nodeSchema }).strict(),
    z
      .object({
        kind: z.literal("condition"),
        op: z.string().max(64),
        args: z.array(operandSchema).max(3),
      })
      .strict(),
  ])
)
export const ruleDocumentSchema: z.ZodType<RuleDocument> = z
  .object({ schemaVersion: z.literal(1), root: nodeSchema })
  .strict()
