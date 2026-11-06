import { BracesIcon } from "lucide-react"
import type { ModelProvider } from "../../model-settings"
import deepseekIcon from "./assets/deepseek.svg"
import openaiIcon from "./assets/openai.svg"
import anthropicIcon from "./assets/anthropic.svg"

/** 官方品牌与兼容协议标识共用同一尺寸，文字名称承担可访问语义。 */
export function ProviderIcon({ type }: { type: ModelProvider["type"] }) {
  return (
    <span
      aria-hidden="true"
      className="model-provider-icon inline-flex shrink-0 items-center justify-center"
    >
      {type === "deepseek" ? (
        <img src={deepseekIcon} width={20} height={20} alt="" />
      ) : type === "openai" ? (
        <img
          src={openaiIcon}
          width={20}
          height={20}
          alt=""
          className="dark:invert"
        />
      ) : type === "anthropic" ? (
        <img
          src={anthropicIcon}
          width={20}
          height={20}
          alt=""
          className="dark:invert"
        />
      ) : (
        <BracesIcon className="size-5 text-muted-foreground" />
      )}
    </span>
  )
}
