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
    endpointHint: "MinIO 的 API 地址通常使用 9000 端口。",
    keyHint: "在 MinIO 控制台创建可读写该桶的访问密钥。",
    icon: Minio,
    endpoint: "http://localhost:9000",
    region: "us-east-1",
    addressingStyle: STORAGE_ADDRESSING_STYLE.PATH,
  },
  {
    id: "r2",
    label: "Cloudflare R2",
    endpointHint: "从 R2 控制台复制账户的 S3 API 地址，去掉末尾的桶名。",
    keyHint: "使用 R2 API 令牌生成的 Access Key ID 和 Secret Access Key。",
    icon: Cloudflare,
    endpoint: "",
    example: "https://<account-id>.r2.cloudflarestorage.com",
    region: "auto",
    addressingStyle: STORAGE_ADDRESSING_STYLE.PATH,
  },
  {
    id: "aws",
    label: "AWS S3",
    endpointHint: "填写桶所在区域的 S3 服务地址，并在高级设置中核对 Region。",
    keyHint: "使用可读写该桶的 IAM 访问密钥 ID 和私有访问密钥。",
    icon: AwsS3,
    endpoint: "https://s3.us-east-1.amazonaws.com",
    region: "us-east-1",
    addressingStyle: STORAGE_ADDRESSING_STYLE.VIRTUAL,
  },
  {
    id: "oss",
    label: "阿里云 OSS",
    endpointHint:
      "从 OSS 控制台复制所在地域的 Endpoint，带上 https://，不含桶名。",
    keyHint: "使用可读写该桶的 RAM 用户 AccessKey ID 和 AccessKey Secret。",
    icon: AlibabaCloud,
    endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
    region: "cn-hangzhou",
    addressingStyle: STORAGE_ADDRESSING_STYLE.VIRTUAL,
  },
] as const

export type StorageProviderPreset = (typeof STORAGE_PROVIDER_PRESETS)[number]

/** 从已保存的 Endpoint 推断品牌，仅用于没有显式选择记录的连接。 */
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
