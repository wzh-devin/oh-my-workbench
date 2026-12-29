import { z } from "zod"
import {
  ruleDocumentSchema,
  type Operand,
  type RuleDocument,
  type RuleNode,
  type RuleSchema,
  type RuleType,
  type RuleValue,
} from "./model"

type Values = Record<string, unknown>
type Read = (facts: Values, context: Values) => RuleValue | undefined
type Argument = { type: RuleType | "null"; read: Read }
type Predicate = (facts: Values, context: Values) => boolean
const fail = (): never => {
  throw new Error("规则格式或参数不正确")
}
const isoDate = z.iso.date()
const isoTimestamp = z.iso.datetime({ offset: true })

/** 带时区时间统一为纳秒，避免不同时区或小数精度产生比较偏差。 */
const timestampValue = (value: string) => {
  const fraction = value.match(/\.(\d{1,9})/)?.[1] ?? ""
  return (
    BigInt(Date.parse(value)) * 1000000n +
    BigInt(fraction.padEnd(9, "0").slice(3))
  )
}

/** 浏览器执行已支持的类型；整数、日历日和带时区时间均先验证。 */
const validValue = (
  value: unknown,
  type: RuleType,
  maxArrayLength = 10
): value is RuleValue => {
  if (type.endsWith("[]"))
    return (
      Array.isArray(value) &&
      value.length <= maxArrayLength &&
      value.every((item) => validValue(item, type.slice(0, -2) as RuleType))
    )
  if (type === "date") return isoDate.safeParse(value).success
  if (type === "timestamp")
    return (
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.test(
        value
      ) &&
      isoTimestamp.safeParse(value).success
    )
  if (type === "number")
    return typeof value === "number" && Number.isSafeInteger(value)
  return typeof value === type
}
/** 数组按元素顺序比较，保持通用协议的等值语义。 */
const equals = (
  left: RuleValue | bigint,
  right: RuleValue | bigint
): boolean =>
  Array.isArray(left) && Array.isArray(right)
    ? left.length === right.length && left.every((v, i) => v === right[i])
    : left === right

/** 编译与业务无关的条件树，运行时不再查找操作符或拆分字段路径。 */
export const compileRule = (
  input: RuleDocument,
  schema: RuleSchema,
  limits: {
    maxDepth?: number
    maxNodes?: number
    maxRuleBytes?: number
    maxStringBytes?: number
    maxArrayLength?: number
  } = {}
): Predicate => {
  const document = ruleDocumentSchema.parse(input)
  const encoder = new TextEncoder()
  if (
    limits.maxRuleBytes &&
    encoder.encode(JSON.stringify(document)).length > limits.maxRuleBytes
  )
    fail()
  let count = 0
  /** 在绑定前校验常量和字段路径，拒绝未声明的原型属性。 */
  const argument = (operand: Operand): Argument => {
    if (operand.kind === "constant") {
      const v = operand.value
      if (limits.maxStringBytes) {
        for (const item of Array.isArray(v) ? v : [v])
          if (
            typeof item === "string" &&
            encoder.encode(item).length > limits.maxStringBytes
          )
            fail()
      }
      const inferred =
        v === null
          ? "null"
          : Array.isArray(v)
            ? v.length
              ? `${typeof v[0]}[]`
              : ""
            : typeof v
      const type = (operand.type ?? inferred) as RuleType | "null"
      if (
        type !== "null"
          ? !validValue(v, type, limits.maxArrayLength)
          : operand.type !== undefined
      )
        fail()
      return { type, read: () => v }
    }
    const source = operand.kind === "fact" ? schema.facts : schema.context
    const type = source[operand.path]
    if (!Object.hasOwn(source, operand.path)) fail()
    const parts = operand.path.split(".")
    return {
      type,
      read: (facts, context) => {
        let value: unknown = operand.kind === "fact" ? facts : context
        for (const part of parts)
          value =
            value && typeof value === "object"
              ? Object.getOwnPropertyDescriptor(value, part)?.value
              : undefined
        if (
          value !== undefined &&
          value !== null &&
          !validValue(value, type, limits.maxArrayLength)
        )
          fail()
        return value as RuleValue | undefined
      },
    }
  }
  /** 只在配置了筛选字段时限制操作符和操作数来源。 */
  const compile = (node: RuleNode, depth: number): Predicate => {
    if (++count > (limits.maxNodes ?? 256) || depth > (limits.maxDepth ?? 8))
      fail()
    if (node.kind === "constant") return () => node.value
    if (node.kind === "not") {
      const child = compile(node.child, depth + 1)
      return (f, c) => !child(f, c)
    }
    if (node.kind === "all" || node.kind === "any") {
      const children = node.children.map((child) => compile(child, depth + 1))
      return node.kind === "all"
        ? (f, c) => children.every((child) => child(f, c))
        : (f, c) => children.some((child) => child(f, c))
    }
    if (schema.operators) {
      const [left, right] = node.args
      if (
        left?.kind !== "fact" ||
        !Object.hasOwn(schema.operators, left.path) ||
        !schema.operators[left.path].includes(node.op) ||
        right?.kind === "fact" ||
        (right?.kind === "constant" && right.value === null)
      )
        fail()
    }
    const args = node.args.map(argument),
      op = node.op
    count += args.length
    if (count > (limits.maxNodes ?? 256)) fail()
    const unary = ["exists", "is_null", "is_empty"].includes(op)
    if (args.length !== (unary ? 1 : op === "between" ? 3 : 2)) fail()
    const a = args[0],
      b = args[1]
    if (!unary) {
      const equality = op === "eq" || op === "ne"
      const collection = ["in", "not_in", "has_any", "has_all"].includes(op)
      if (collection) {
        if (
          !b.type.endsWith("[]") ||
          (["in", "not_in"].includes(op)
            ? a.type !== b.type.slice(0, -2)
            : a.type !== b.type)
        )
          fail()
      } else if (equality) {
        if (a.type !== b.type && a.type !== "null" && b.type !== "null") fail()
      } else if (op === "contains") {
        if (a.type !== "string" || b.type !== "string") fail()
      } else if (
        !["gt", "gte", "lt", "lte", "between"].includes(op) ||
        !["number", "string", "date", "timestamp"].includes(a.type) ||
        a.type !== b.type ||
        (op === "between" && args[2].type !== a.type)
      )
        fail()
    } else if (
      op === "is_empty" &&
      a.type !== "string" &&
      !a.type.endsWith("[]")
    )
      fail()
    return (facts, context) => {
      const values = args.map((arg) => {
          const value = arg.read(facts, context)
          return arg.type === "timestamp" && typeof value === "string"
            ? timestampValue(value)
            : value
        }),
        left = values[0],
        right = values[1]
      if (op === "exists") return left !== undefined
      if (values.some((v) => v === undefined)) fail()
      const x = left as RuleValue | bigint,
        y = right as RuleValue | bigint
      if (op === "is_null") return x === null
      if (op === "is_empty")
        return (
          x !== null &&
          (typeof x === "string" || Array.isArray(x)) &&
          x.length === 0
        )
      if (op === "eq") return equals(x, y)
      if (op === "ne") return !equals(x, y)
      if (x === null || y === null) return false
      switch (op) {
        case "contains":
          return (x as string).includes(y as string)
        case "in":
          return (y as RuleValue[]).some((v) => equals(x, v))
        case "not_in":
          return !(y as RuleValue[]).some((v) => equals(x, v))
        case "has_any":
          return (y as RuleValue[]).some((v) =>
            (x as RuleValue[]).some((item) => equals(item, v))
          )
        case "has_all":
          return (y as RuleValue[]).every((v) =>
            (x as RuleValue[]).some((item) => equals(item, v))
          )
        case "gt":
          return (
            (x as string | number | bigint) > (y as string | number | bigint)
          )
        case "gte":
          return (
            (x as string | number | bigint) >= (y as string | number | bigint)
          )
        case "lt":
          return (
            (x as string | number | bigint) < (y as string | number | bigint)
          )
        case "lte":
          return (
            (x as string | number | bigint) <= (y as string | number | bigint)
          )
        case "between":
          return (
            values[2] !== null &&
            (x as string | number | bigint) >=
              (y as string | number | bigint) &&
            (x as string | number | bigint) <=
              (values[2] as string | number | bigint)
          )
        default:
          return fail()
      }
    }
  }
  return compile(document.root, 1)
}
