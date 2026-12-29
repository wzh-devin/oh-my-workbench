import { readFileSync, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { Plugin } from "vite"

/** 只把图标索引放入 JS。开发时直接读包，生产构建为每个品牌输出一张独立图片。 */
export function modelIcons(): Plugin {
  const root = new URL(
    "../node_modules/@lobehub/icons-static-svg/",
    import.meta.url
  )
  const { version } = JSON.parse(
    readFileSync(new URL("package.json", root), "utf8")
  )
  const directory = fileURLToPath(new URL("icons/", root))
  const files = new Set(readdirSync(directory))
  const icons: Record<string, string> = {}
  for (const file of files) {
    if (!/^[a-z0-9]+\.svg$/.test(file)) continue
    const key = file.slice(0, -4)
    const color = key + "-color.svg"
    // 彩色版含 currentColor 时外部图片无法继承主题色，改用单色遮罩。
    icons[key] =
      key !== "reflection" &&
      key !== "openrouter" &&
      files.has(color) &&
      !readFileSync(directory + color, "utf8").includes("currentColor")
        ? color
        : file
  }
  const output = "assets/lobe-icons-" + version + "/"
  return {
    name: "workbench-model-icons",
    /** 开发服务器不需要为几百个 SVG 分别加载 JS 模块。 */
    config(_, { command }) {
      const base =
        command === "serve"
          ? "/node_modules/@lobehub/icons-static-svg/icons/"
          : "/" + output
      return { define: { __LOBE_ICONS__: JSON.stringify({ base, icons }) } }
    },
    /** 按锁定的包版本缓存独立资源，用户浏览时仅请求可见的品牌。 */
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: output + "LICENSE",
        source: readFileSync(
          new URL(
            "../src/features/agent/settings/assets/provider-icons/LICENSE",
            import.meta.url
          )
        ),
      })
      for (const file of Object.values(icons)) {
        this.emitFile({
          type: "asset",
          fileName: output + file,
          source: readFileSync(directory + file),
        })
      }
    },
  }
}
