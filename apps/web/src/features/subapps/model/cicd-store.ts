import { useCallback, useMemo, useSyncExternalStore } from "react"

/** 应用的 Git 仓库与 CI/CD 流水线配置（后端接口就绪前暂存本地）。 */
export type CicdConfig = {
  repoUrl: string
  branch: string
  rootDir: string
  buildCommand: string
  startCommand: string
  healthCheckPath: string
  autoDeploy: boolean
  prPreview: boolean
  webhookSecret: string
}

const STORAGE_PREFIX = "workbench:subapp:cicd:"
const CHANGE_EVENT = "workbench:subapp:cicd-change"
const ANSI_ESCAPE_RE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`,
  "g"
)

const DEFAULT_CICD_CONFIG: CicdConfig = {
  repoUrl: "",
  branch: "main",
  rootDir: "./",
  buildCommand: "",
  startCommand: "",
  healthCheckPath: "/healthz",
  autoDeploy: true,
  prPreview: false,
  webhookSecret: "whsec_workbench_demo_secret",
}

/** 清理日志和错误摘要中的 ANSI 颜色转义符，避免表格与详情出现乱码。 */
export function stripAnsi(text: string): string {
  return text
    .replace(ANSI_ESCAPE_RE, "")
    .replace(/\[(?:\d{1,3};)*\d{1,3}m/g, "")
    .trim()
}

/** 从 GitHub URL 中提取 owner/repo 展示名。 */
export function formatRepoSlug(repoUrl: string): string {
  const trimmed = repoUrl.trim().replace(/\.git$/, "").replace(/\/$/, "")
  const match = trimmed.match(/github\.com[:/]([^/]+\/[^/]+)$/i)
  return match ? match[1] : trimmed
}

function readRawCicdConfig(appId: string): string {
  try {
    return window.localStorage.getItem(`${STORAGE_PREFIX}${appId}`) ?? ""
  } catch {
    return ""
  }
}

function parseCicdConfig(raw: string): CicdConfig {
  if (!raw) return DEFAULT_CICD_CONFIG
  try {
    return { ...DEFAULT_CICD_CONFIG, ...(JSON.parse(raw) as Partial<CicdConfig>) }
  } catch {
    return DEFAULT_CICD_CONFIG
  }
}

/** 读取并更新当前应用的 CI/CD 配置，跨页签自动同步。 */
export function useCicdConfig(appId: string) {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const handler = (event: Event) => {
        const detail = (event as CustomEvent<{ appId: string }>).detail
        if (!detail || detail.appId === appId) onStoreChange()
      }
      window.addEventListener(CHANGE_EVENT, handler)
      window.addEventListener("storage", handler)
      return () => {
        window.removeEventListener(CHANGE_EVENT, handler)
        window.removeEventListener("storage", handler)
      }
    },
    [appId]
  )

  const raw = useSyncExternalStore(
    subscribe,
    () => readRawCicdConfig(appId),
    () => ""
  )
  const config = useMemo(() => parseCicdConfig(raw), [raw])

  const saveConfig = useCallback(
    (next: CicdConfig) => {
      try {
        window.localStorage.setItem(
          `${STORAGE_PREFIX}${appId}`,
          JSON.stringify(next)
        )
      } catch {
        // Ignore storage quota errors in private mode.
      }
      window.dispatchEvent(
        new CustomEvent(CHANGE_EVENT, { detail: { appId } })
      )
    },
    [appId]
  )

  return { config, saveConfig }
}
