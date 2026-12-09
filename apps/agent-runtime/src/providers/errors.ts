import { HttpError } from "./http.ts"

const messages = {
  INVALID_CONFIG: "服务商配置无效，请检查地址、认证和超时设置",
  UNSUPPORTED_PROTOCOL: "尚未支持此协议的调用测试",
  AUTH_FAILED: "供应商拒绝了认证凭据",
  FORBIDDEN: "当前凭据无权访问供应商接口",
  RATE_LIMITED: "供应商请求受限，请稍后重试",
  ENDPOINT_UNAVAILABLE: "供应商接口不存在或不支持，请检查地址与协议",
  REDIRECT_REJECTED: "供应商接口返回重定向，请填写最终 API 地址",
  REQUEST_REJECTED: "供应商拒绝了调用参数，请检查模型协议与参数兼容性",
  UPSTREAM_ERROR: "供应商请求失败",
  INVALID_RESPONSE: "供应商响应不符合本次检查要求",
  RESPONSE_TOO_LARGE: "供应商响应超过大小限制",
  NETWORK_ERROR: "无法完成供应商网络请求",
  TIMEOUT: "供应商请求超时",
} as const

export type TestErrorCode = keyof typeof messages

export class TestFailure extends Error {
  readonly code: TestErrorCode

  constructor(code: TestErrorCode, httpStatus?: number) {
    super(
      httpStatus !== undefined &&
        Number.isInteger(httpStatus) &&
        httpStatus >= 400 &&
        httpStatus <= 599
        ? `${messages[code]}（HTTP ${httpStatus}）`
        : messages[code]
    )
    this.name = "TestFailure"
    this.code = code
  }
}

export class NotImplementedError extends Error {
  constructor() {
    super("模型业务尚未实现")
  }
}

export function toTestFailure(error: unknown): TestFailure | undefined {
  if (error instanceof TestFailure) return error
  if (!(error instanceof HttpError)) return undefined
  if (error.code !== "HTTP_STATUS") return new TestFailure(error.code)

  const status = error.status ?? 0
  if (status >= 300 && status < 400) return new TestFailure("REDIRECT_REJECTED")
  if (status === 401) return new TestFailure("AUTH_FAILED")
  if (status === 403) return new TestFailure("FORBIDDEN")
  if (status === 404 || status === 405)
    return new TestFailure("ENDPOINT_UNAVAILABLE")
  if (status === 429) return new TestFailure("RATE_LIMITED")
  if (status === 400 || status === 422)
    return new TestFailure("REQUEST_REJECTED", status)
  return new TestFailure("UPSTREAM_ERROR", status)
}
