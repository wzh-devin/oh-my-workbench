import { GithubDark } from "@/components/ui/svgs/githubDark"
import { GithubLight } from "@/components/ui/svgs/githubLight"
import { Google } from "@/components/ui/svgs/google"

export const SSO_PROVIDER = { GOOGLE: "google", GITHUB: "github" } as const
export type SSOProvider = (typeof SSO_PROVIDER)[keyof typeof SSO_PROVIDER]

export const SSO_RESULT = {
  UNLINKED: "unlinked",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
  FAILED: "failed",
  CONFLICT: "conflict",
  SIGNED_IN: "signed_in",
  BOUND: "bound",
} as const
export type SSOResult = (typeof SSO_RESULT)[keyof typeof SSO_RESULT]

export const SSO_MESSAGE: Record<SSOResult, string> = {
  [SSO_RESULT.UNLINKED]: "请先使用密码登录，在「账号安全」中绑定此账号",
  [SSO_RESULT.CANCELLED]: "已取消授权，可重新尝试",
  [SSO_RESULT.EXPIRED]: "授权已过期，请重新操作",
  [SSO_RESULT.FAILED]: "第三方授权失败，请重试",
  [SSO_RESULT.CONFLICT]: "此登录方式已绑定，请刷新后重试",
  [SSO_RESULT.SIGNED_IN]: "未能建立登录会话，请检查浏览器 Cookie 设置",
  [SSO_RESULT.BOUND]: "已绑定第三方登录",
}

/** 只接受回调协议定义的状态，避免展示任意 URL 文本。 */
export function isSSOResult(value: string | null): value is SSOResult {
  return value !== null && Object.hasOwn(SSO_MESSAGE, value)
}

export const AUTH_PROVIDERS = [
  {
    id: SSO_PROVIDER.GOOGLE,
    label: "Google 登录",
    logo: <Google aria-hidden="true" data-icon="inline-start" />,
  },
  {
    id: SSO_PROVIDER.GITHUB,
    label: "GitHub 登录",
    logo: (
      <>
        <GithubLight
          aria-hidden="true"
          data-icon="inline-start"
          className="dark:hidden"
        />
        <GithubDark
          aria-hidden="true"
          data-icon="inline-start"
          className="hidden dark:block"
        />
      </>
    ),
  },
]
