import type { ReactNode } from "react"
import {
  Box,
  FileText,
  FileSpreadsheet,
  FileImage,
  FileCode,
  Braces,
  FileArchive,
  Terminal,
  Presentation,
  FolderTree,
  ArrowRightLeft,
  Search,
  Library,
  Cable,
} from "lucide-react"
import {
  PACKAGE_MANAGER,
  type PackageManager,
} from "@workbench/agent-tools/enums"

// Devicon 2.18.0 (MIT, see logos/LICENSE). No registry-controlled images or remote requests.
const logos = import.meta.glob<string>("./logos/*.svg", {
  eager: true,
  import: "default",
})
const aliases: Record<string, string> = {
  node: "nodejs",
  python3: "python",
  jdk: "java",
  mvn: "maven",
  golang: "go",
  rustc: "rust",
  deno: "denojs",
  pip: "pypi",
  pip3: "pypi",
  apt: "linux",
  sqlite3: "sqlite",
  vue: "vuejs",
  nvim: "neovim",
  torch: "pytorch",
  "openssh-client": "ssh",
}
const mono = new Set(["rust", "linux", "express", "bash", "ssh"])
export const managerInfo = {
  [PACKAGE_MANAGER.MISE]: {
    label: "开发工具",
    icon: "node",
    names: ["node", "java", "python", "go", "pnpm", "maven"],
  },
  [PACKAGE_MANAGER.APT]: {
    label: "Linux 软件",
    icon: "linux",
    names: ["jq", "tree", "sqlite3", "ripgrep", "unzip", "rsync"],
  },
  [PACKAGE_MANAGER.NPM]: {
    label: "npm 依赖",
    icon: "npm",
    names: ["react", "typescript", "vite", "vue", "lodash", "express"],
  },
  [PACKAGE_MANAGER.PIP]: {
    label: "Python 依赖",
    icon: "pypi",
    names: ["requests", "pandas", "numpy", "pillow", "pytest", "flask"],
  },
} satisfies Record<
  PackageManager,
  { label: string; icon: string; names: string[] }
>
export const displayNames: Record<string, string> = {
  node: "Node.js",
  java: "JDK",
  libreoffice: "LibreOffice",
  tesseract: "Tesseract",
  pandoc: "Pandoc",
  rg: "ripgrep",
  bash: "Bash",
  python: "Python",
  git: "Git",
  go: "Go",
  maven: "Maven",
  deno: "Deno",
  bun: "Bun",
  rust: "Rust",
  rustc: "Rust",
  yarn: "Yarn",
}

const symbols: Record<string, ReactNode> = {
  tree: <FolderTree />,
  jq: <Braces />,
  rsync: <ArrowRightLeft />,
  ripgrep: <Search />,
  requests: <Cable />,
  urllib3: <Cable />,
}
const formats = [
  { pattern: /^lib/, icon: <Library /> },
  { pattern: /xlsx|excel/, icon: <FileSpreadsheet /> },
  { pattern: /pptx/, icon: <Presentation /> },
  { pattern: /pdf|docx|markdown/, icon: <FileText /> },
  { pattern: /pillow|image|tesseract/, icon: <FileImage /> },
  { pattern: /xml|html/, icon: <FileCode /> },
  { pattern: /zip|^tar$/, icon: <FileArchive /> },
]

/** Prefer a known brand mark, otherwise use the package's function or ecosystem. */
export function PackageIcon({
  name,
  manager,
  large = false,
}: {
  name: string
  manager?: PackageManager
  large?: boolean
}) {
  const key = name.toLowerCase()
  const icon = Object.hasOwn(aliases, key) ? aliases[key] : key
  const url = logos["./logos/" + icon + ".svg"]
  const size = large ? "size-8" : "size-5"
  if (url)
    return (
      <img
        alt=""
        aria-hidden
        src={url}
        className={
          size +
          " shrink-0 object-contain " +
          (mono.has(icon) ? "dark:invert" : "")
        }
      />
    )
  const glyph =
    (Object.hasOwn(symbols, key) ? symbols[key] : null) ??
    formats.find((f) => f.pattern.test(key))?.icon ??
    (manager === PACKAGE_MANAGER.APT ? <Terminal /> : <Box />)
  return (
    <span
      aria-hidden
      className={size + " shrink-0 text-muted-foreground [&>svg]:size-full"}
    >
      {glyph}
    </span>
  )
}
