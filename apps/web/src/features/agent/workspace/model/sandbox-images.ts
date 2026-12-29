import type { ImageGrant } from "../api/workspace-api"

/** Resolve preset notes across node revisions, giving custom registrations precedence. */
export function imageDescription(image: string, grant?: ImageGrant) {
  if (grant) return grant.description
  // Release builds append the sandbox variant to the workbench version tag.
  const release =
    /:(?:latest|v\d+\.\d+\.\d+)-sandbox(?:-(workspace|documents|toolchain))?$/.exec(
      image
    )
  switch (release ? `omw-sandbox:${release[1] ?? "latest"}` : image) {
    case "omw-sandbox:workspace":
      return "预装 Git、Node.js、npm、JDK、Python 和 Go，支持 Office 文档处理、PDF 转换和 OCR 识别。"
    case "omw-sandbox:latest":
      return "轻量 Linux 环境，按需安装工具和依赖。"
    case "omw-sandbox:full":
    case "omw-sandbox:documents":
      return "预装 LibreOffice、PDF 和 OCR 工具，可转换文档、识别扫描件。"
    case "omw-sandbox:toolchain":
      return "预装 Git、Node.js、JDK、Python 和 Go，可直接编译和运行项目。"
  }
}
