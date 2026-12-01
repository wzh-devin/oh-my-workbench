import type { Plugin } from "./plugin-catalog"

/** 目录说明使用同一阅读结构；连接字段仍由详情表单承载。 */
export function PluginGuide({ plugin }: { plugin: Plugin }) {
  return (
    <article
      aria-label={`${plugin.name}使用说明`}
      className="flex flex-col gap-6 text-sm leading-relaxed"
    >
      {plugin.guide && (
        <>
          <section className="flex flex-col gap-2">
            <h3 className="font-medium">功能介绍</h3>
            <p className="text-muted-foreground">{plugin.guide.overview}</p>
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="font-medium">主要能力</h3>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-muted-foreground">
              {plugin.guide.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="font-medium">使用方式</h3>
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-muted-foreground">
              {plugin.guide.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="font-medium">示例指令</h3>
            <ul className="flex flex-col gap-3 border-l-2 border-border pl-3 text-muted-foreground">
              {plugin.guide.examples.map((example) => (
                <li key={example}>{example}</li>
              ))}
            </ul>
          </section>
        </>
      )}
      {plugin.permissions.length > 0 && (
        <section aria-label="所需权限" className="flex flex-col gap-2">
          <h3 className="font-medium">所需权限</h3>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-muted-foreground">
            {plugin.permissions.map((permission) => (
              <li key={permission}>{permission}</li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}
