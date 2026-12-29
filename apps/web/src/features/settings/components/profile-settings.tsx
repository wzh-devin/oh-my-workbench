import { useId, useRef, useState, type FormEvent } from "react"
import { UserRoundIcon } from "lucide-react"
import { toast } from "sonner"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/features/auth/hooks/auth-context"
import {
  accountProfile,
  personalProfileSchema,
  type PersonalProfile,
} from "@/features/workbench/model/model"
import { useWorkbench } from "@/features/workbench/model/store"
import { SettingGroup } from "./sections/setting-group"
import { SettingRow } from "./sections/setting-row"
import { SettingsSection } from "./sections/settings-section"

/** 居中裁剪并缩小本地图片，只将正方形缩略图随资料提交。 */
async function readAvatar(file: File) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 5 * 1024 * 1024
  )
    throw new Error("请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片")
  const image = await createImageBitmap(file)
  try {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("无法处理头像，请重试")
    const side = Math.min(image.width, image.height)
    ctx.fillStyle = "white"
    ctx.fillRect(0, 0, 256, 256)
    ctx.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      256,
      256
    )
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]
  } finally {
    image.close()
  }
}

/** 头像和文字共享一份草稿，保存成功后才更新工作台头像。 */
export function ProfileSettings() {
  const { user, saveProfile } = useAuth()
  const { data } = useWorkbench()
  const saved = accountProfile(user, data.profile)
  const [draft, setDraft] = useState<PersonalProfile | null>(null)
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const picker = useRef<HTMLInputElement>(null)
  const id = useId()
  const profile = draft ?? saved
  const dirty =
    profile.name.trim() !== saved.name ||
    profile.email.trim() !== saved.email ||
    profile.avatar !== saved.avatar
  const busy = reading || saving

  /** 解码失败时保留之前的图片和正在编辑的文字。 */
  async function selectAvatar(file: File) {
    setError("")
    setReading(true)
    try {
      const avatar = await readAvatar(file)
      setDraft((current) => ({ ...(current ?? saved), avatar }))
    } catch (failure) {
      setError(
        failure instanceof Error && !(failure instanceof DOMException)
          ? failure.message
          : "图片读取失败，请重新选择"
      )
    } finally {
      setReading(false)
    }
  }

  /** 校验完整草稿并在保存失败时保留重试入口。 */
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!dirty || busy) return
    const result = personalProfileSchema.safeParse({
      ...profile,
      email: profile.email.trim(),
    })
    if (!result.success) {
      setError(result.error.issues[0].message)
      return
    }
    setSaving(true)
    setError("")
    try {
      await saveProfile(result.data)
      setDraft(null)
      toast.success("个人资料已保存")
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败，请重试")
    } finally {
      setSaving(false)
    }
  }
  return (
    <form
      onSubmit={save}
      className="flex min-w-0 flex-col gap-3"
      aria-busy={busy}
    >
      <SettingsSection title="基本信息">
        <SettingGroup legend="个人资料">
          <SettingRow title="头像">
            <div className="flex w-full flex-wrap items-center gap-3">
              <Avatar size="lg">
                {profile.avatar && (
                  <AvatarImage
                    src={`data:image/jpeg;base64,${profile.avatar}`}
                    alt="头像预览"
                  />
                )}
                <AvatarFallback>
                  <UserRoundIcon className="size-5" aria-hidden="true" />
                </AvatarFallback>
              </Avatar>
              <input
                ref={picker}
                hidden
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="选择头像文件"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ""
                  if (file) void selectAvatar(file)
                }}
              />
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  title="支持 JPG、PNG 或 WebP，最大 5 MB"
                  onClick={() => picker.current?.click()}
                >
                  {reading
                    ? "处理中…"
                    : profile.avatar
                      ? "更换头像"
                      : "上传头像"}
                </Button>
                {profile.avatar && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setDraft({ ...profile, avatar: "" })
                      setError("")
                    }}
                  >
                    移除头像
                  </Button>
                )}
              </div>
            </div>
          </SettingRow>
          <SettingRow title="显示名称" labelFor={`${id}-name`}>
            <Input
              id={`${id}-name`}
              value={profile.name}
              autoComplete="nickname"
              disabled={saving}
              placeholder="输入显示名称"
              required
              maxLength={100}
              onChange={(event) =>
                setDraft({ ...profile, name: event.target.value })
              }
            />
          </SettingRow>
          <SettingRow title="联系邮箱" labelFor={`${id}-email`} last>
            <Input
              id={`${id}-email`}
              type="email"
              value={profile.email}
              autoComplete="email"
              disabled={saving}
              placeholder="输入联系邮箱（选填）"
              maxLength={256}
              onChange={(event) =>
                setDraft({ ...profile, email: event.target.value })
              }
            />
          </SettingRow>
        </SettingGroup>
      </SettingsSection>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {dirty && (
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setDraft(null)
              setError("")
            }}
          >
            取消
          </Button>
          <Button type="submit" size="sm" disabled={busy}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </div>
      )}
    </form>
  )
}
