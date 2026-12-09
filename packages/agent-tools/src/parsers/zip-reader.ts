import { fromBuffer, type Entry, type ZipFile } from "yauzl"
import type { Readable } from "node:stream"
import { OFFICE_LIMITS } from "../enums.ts"

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

/** 对实际解压内容校验 CRC，损坏条目不能作为正常文本返回。 */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** 仅在内存中读取 ZIP：不落盘、不解析外部路径，目录和实际解压字节均受限。 */
export class ZipArchive {
  private readonly zip: ZipFile
  private readonly entries = new Map<string, Entry>()
  private readBytes = 0
  private failure: Error | undefined

  private constructor(zip: ZipFile) {
    this.zip = zip
    zip.on("error", (error: Error) => {
      this.failure = error
    })
  }

  /** 完整验证中央目录后才允许读取；重复、加密、特殊文件和不支持的压缩方式直接拒绝。 */
  static async open(bytes: Uint8Array): Promise<ZipArchive> {
    if (bytes.byteLength > OFFICE_LIMITS.FILE_BYTES)
      throw new Error("Office 文件超过 20 MiB 解析上限，未返回部分内容")
    const zip = await new Promise<ZipFile>((resolve, reject) => {
      fromBuffer(
        Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        {
          lazyEntries: true,
          autoClose: false,
          validateEntrySizes: true,
          strictFileNames: true,
        },
        (error, file) => (error ? reject(error) : resolve(file!))
      )
    })
    const archive = new ZipArchive(zip)
    try {
      await new Promise<void>((resolve, reject) => {
        let total = 0
        zip.once("error", reject)
        zip.once("end", () => {
          zip.off("error", reject)
          resolve()
        })
        zip.on("entry", (entry: Entry) => {
          try {
            const name = entry.fileName
            const fileType = (entry.externalFileAttributes >>> 16) & 0xf000
            if (
              archive.entries.size >= OFFICE_LIMITS.ZIP_ENTRIES ||
              archive.entries.has(name)
            )
              throw new Error("ZIP 条目过多或名称重复")
            if (
              name.includes("\0") ||
              name.includes("\\") ||
              name.startsWith("/") ||
              name.split("/").includes("..")
            )
              throw new Error("ZIP 条目路径无效")
            if (
              (entry.generalPurposeBitFlag & 1) !== 0 ||
              ![0, 8].includes(entry.compressionMethod)
            )
              throw new Error("不支持加密 ZIP 或该压缩方式")
            if (fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000)
              throw new Error("ZIP 包含特殊文件或符号链接")
            total += entry.uncompressedSize
            if (
              !Number.isSafeInteger(total) ||
              entry.uncompressedSize > OFFICE_LIMITS.ZIP_ENTRY_BYTES ||
              total > OFFICE_LIMITS.ZIP_TOTAL_BYTES
            )
              throw new Error("ZIP 解压体积超过解析上限，未返回部分内容")
            archive.entries.set(name, entry)
            zip.readEntry()
          } catch (error) {
            reject(error)
          }
        })
        zip.readEntry()
      })
      return archive
    } catch (error) {
      zip.close()
      throw error
    }
  }

  /** 返回目录副本，供格式策略定位文档部件。 */
  listNames(): string[] {
    return [...this.entries.keys()]
  }

  /** 按实际流量限制解压，并验证大小、CRC 和文本编码；任何错误都中止本次解析。 */
  async readText(name: string): Promise<string | null> {
    if (this.failure) throw this.failure
    const entry = this.entries.get(name)
    if (!entry) return null
    const stream = await new Promise<Readable>((resolve, reject) => {
      this.zip.openReadStream(entry, (error, result) =>
        error ? reject(error) : resolve(result!)
      )
    })
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of stream) {
      const buffer = Buffer.from(chunk)
      size += buffer.byteLength
      this.readBytes += buffer.byteLength
      if (
        size > OFFICE_LIMITS.ZIP_ENTRY_BYTES ||
        this.readBytes > OFFICE_LIMITS.ZIP_TOTAL_BYTES
      ) {
        stream.destroy()
        throw new Error("ZIP 实际解压体积超过解析上限，未返回部分内容")
      }
      chunks.push(buffer)
    }
    const bytes = Buffer.concat(chunks, size)
    if (size !== entry.uncompressedSize || crc32(bytes) !== entry.crc32)
      throw new Error(`文档部件 ${name} 大小或 CRC 校验失败`)
    const encoding =
      bytes[0] === 0xff && bytes[1] === 0xfe
        ? "utf-16le"
        : bytes[0] === 0xfe && bytes[1] === 0xff
          ? "utf-16be"
          : "utf-8"
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  }

  /** 释放 ZIP 读取句柄。 */
  close(): void {
    this.zip.close()
  }
}
