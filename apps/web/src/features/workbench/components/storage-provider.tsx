import { AlibabaCloud } from "@/components/ui/svgs/alibabaCloud"
import { AwsS3 } from "@/components/ui/svgs/awsS3"
import { Cloudflare } from "@/components/ui/svgs/cloudflare"
import { Minio } from "@/components/ui/svgs/minio"

export const STORAGE_ADDRESSING_STYLE = {
  PATH: "path",
  VIRTUAL: "virtual",
} as const
export type StorageAddressingStyle =
  (typeof STORAGE_ADDRESSING_STYLE)[keyof typeof STORAGE_ADDRESSING_STYLE]

export const STORAGE_PROVIDER_PRESETS = [
  {
    id: "minio",
    label: "MinIO",
    caption: "本地 / 自建",
    icon: Minio,
    endpoint: "http://localhost:9000",
    region: "us-east-1",
    addressingStyle: STORAGE_ADDRESSING_STYLE.PATH,
  },
  {
    id: "r2",
    label: "Cloudflare R2",
    caption: "全球对象存储",
    icon: Cloudflare,
    endpoint: "https://<account-id>.r2.cloudflarestorage.com",
    region: "auto",
    addressingStyle: STORAGE_ADDRESSING_STYLE.PATH,
  },
  {
    id: "aws",
    label: "AWS S3",
    caption: "标准 S3 协议",
    icon: AwsS3,
    endpoint: "https://s3.us-east-1.amazonaws.com",
    region: "us-east-1",
    addressingStyle: STORAGE_ADDRESSING_STYLE.VIRTUAL,
  },
  {
    id: "oss",
    label: "阿里云 OSS",
    caption: "国内高速访问",
    icon: AlibabaCloud,
    endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
    region: "cn-hangzhou",
    addressingStyle: STORAGE_ADDRESSING_STYLE.VIRTUAL,
  },
] as const

export type StorageProviderPreset = (typeof STORAGE_PROVIDER_PRESETS)[number]

/** 根据 Endpoint 识别对应的对象存储品牌服务商，用于弹窗与列表的品牌图标联动。 */
export function detectStorageProvider(
  endpoint: string
): StorageProviderPreset | null {
  const lower = endpoint.trim().toLowerCase()
  if (!lower) return null
  if (lower.includes("aliyuncs.com")) return STORAGE_PROVIDER_PRESETS[3]
  if (lower.includes("amazonaws.com")) return STORAGE_PROVIDER_PRESETS[2]
  if (lower.includes("cloudflarestorage.com"))
    return STORAGE_PROVIDER_PRESETS[1]
  if (
    lower.includes("localhost:9000") ||
    lower.includes("127.0.0.1:9000") ||
    lower.includes("minio")
  ) {
    return STORAGE_PROVIDER_PRESETS[0]
  }
  return null
}
