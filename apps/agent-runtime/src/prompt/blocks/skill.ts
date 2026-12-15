/** Release facts of an installed skill, as sent by the API. */
export type SkillFacts = {
  name: string
  source: string
  version: string
  digest: string
  dir: string
  files: string[]
}

/** Wrap a skill's SKILL.md body with its provenance and readable files; the skills section states how skills are used. */
export function skillBlock(skill: SkillFacts, body: string): string {
  const attrs = [
    `name=${JSON.stringify(skill.name)}`,
    `source=${JSON.stringify(skill.source)}`,
    `version=${JSON.stringify(skill.version)}`,
    `digest=${JSON.stringify(skill.digest.slice(0, 8))}`,
    `dir=${JSON.stringify(skill.dir)}`,
    `files=${JSON.stringify(skill.files.join(","))}`,
  ].join(" ")
  return `<skill ${attrs}>\n${body}\n</skill>`
}
