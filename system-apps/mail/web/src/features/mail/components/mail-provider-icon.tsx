import qq_mail from "@/assets/qq-mail.png"
import { Gmail } from "@/components/ui/svgs/gmail"
import { MAIL_PROVIDER, type MailProvider } from "../model/model"

const icons = {
  [MAIL_PROVIDER.QQ]: (
    <img src={qq_mail} className="size-4 shrink-0" alt="" aria-hidden="true" />
  ),
  [MAIL_PROVIDER.GMAIL]: (
    <Gmail className="size-4 shrink-0" aria-hidden="true" />
  ),
}

/** 使用随邮箱应用打包的服务商图标。 */
export function MailProviderIcon({ provider }: { provider: MailProvider }) {
  return icons[provider]
}
