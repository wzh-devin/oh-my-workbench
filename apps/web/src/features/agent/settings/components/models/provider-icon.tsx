import { ServerIcon } from "lucide-react"
import { cn } from "cn"
import { PROVIDER_PRESETS } from "../../model/provider-presets"

declare const __LOBE_ICONS__: { base: string; icons: Record<string, string> }

const logos = new Map<string, { url: string; color: boolean }>()
for (const [key, file] of Object.entries(__LOBE_ICONS__.icons)) {
  logos.set(key, {
    url: __LOBE_ICONS__.base + file,
    color: file.endsWith("-color.svg"),
  })
}
// OpenRouter 另有一批未收入 Lobe Icons 的作者标识。只使用本地审核过的文件。
const extra = import.meta.glob<string>(
  "../../assets/model-icons/*.{svg,png,jpg,webp}",
  {
    eager: true,
    import: "default",
    query: "?no-inline",
  }
)
for (const [path, url] of Object.entries(extra)) {
  const key = path
    .slice(path.lastIndexOf("/") + 1)
    .replace(/(-color)?\.[^.]+$/, "")
  logos.set(key, {
    url,
    color:
      key !== "writer" &&
      (!path.endsWith(".svg") || path.endsWith("-color.svg")),
  })
}

const aliases = new Map([
  ["amazon", "aws"],
  ["bytedance-seed", "bytedance"],
  ["cognitivecomputations", "dolphin"],
  ["glm", "zai"],
  ["gpt", "openai"],
  ["ibm-granite", "ibm"],
  ["inclusionai", "ling"],
  ["inference-net", "inference"],
  ["llama", "meta"],
  ["meta-llama", "meta"],
  ["mistralai", "mistral"],
  ["moonshotai", "moonshot"],
  ["rekaai", "reka"],
  ["typesafe", "typesafeai"],
  ["xiaomi", "xiaomimimo"],
])

/** 按模型 ID 识别品牌，兼容 OpenRouter 别名、带作者前缀的代理和直接接入的模型。 */
function modelBrand(modelId: string) {
  const [namespace, slug] = modelId.toLowerCase().replace(/^~/, "").split("/")
  const family = (slug ?? namespace).split(/[-.:]/, 1)[0]
  if (!slug) {
    const key = aliases.get(family) ?? family
    return logos.has(key) ? key : undefined
  }
  // 同一作者下的不同产品可以有独立标识，其他模型使用作者图标。
  if (namespace === "google" && (family === "gemini" || family === "gemma"))
    return family
  if (namespace === "moonshotai" && family === "kimi") return "kimi"
  if (namespace === "x-ai" && family === "grok") return "grok"
  if (namespace === "anthropic" && family === "claude") return "claude"
  return (
    aliases.get(namespace) ??
    (logos.has(namespace) ? namespace : namespace.replaceAll("-", ""))
  )
}

const brandColors: Record<string, string> = {
  deepseek: "bg-blue-600 dark:bg-blue-400",
  gemini: "bg-indigo-500 dark:bg-indigo-400",
  anthropic: "bg-orange-700 dark:bg-orange-400",
}

/** 导航保留服务商标识，模型列表、编辑器和对话选择器共享品牌图标。 */
export function ProviderIcon({
  presetId,
  modelId,
  className,
}: {
  presetId?: string
  modelId?: string
  className?: string
}) {
  const brand = modelId ? modelBrand(modelId) : undefined
  const logo = brand ? logos.get(brand) : undefined
  const icon = brand
    ? logo?.url
    : PROVIDER_PRESETS.find((preset) => preset.id === presetId)?.icon
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center",
        className
      )}
    >
      {logo?.color ? (
        <img src={logo.url} className="size-full object-contain" alt="" />
      ) : icon ? (
        <span
          className={cn(
            "size-full mask-contain mask-center mask-no-repeat",
            brandColors[brand ?? presetId ?? ""] ?? "bg-foreground"
          )}
          style={{ maskImage: `url("${icon}")` }}
        />
      ) : brand ? (
        <span className="text-xs font-semibold">
          {brand.slice(0, 2).toUpperCase()}
        </span>
      ) : (
        <ServerIcon className="size-full" />
      )}
    </span>
  )
}
