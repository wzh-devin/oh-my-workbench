export type FileTreeEntry = {
  path: string
  additions?: number
  deletions?: number
}
export type FileTreeNode = {
  name: string
  children: string[]
  file?: FileTreeEntry
}

/** 文件和变更共用目录结构，前缀区分同名目录与文件。 */
export function buildFileTree(files: FileTreeEntry[]) {
  const nodes: Record<string, FileTreeNode> = {
    root: { name: "文件", children: [] },
  }
  for (const file of files) {
    const parts = file.path.split("/").filter(Boolean)
    let parent = "root"
    for (let index = 0; index < parts.length - 1; index++) {
      const id = `dir:${parts.slice(0, index + 1).join("/")}`
      if (!nodes[id]) {
        nodes[id] = { name: parts[index], children: [] }
        nodes[parent].children.push(id)
      }
      parent = id
    }
    const id = `file:${file.path}`
    nodes[id] = { name: parts.at(-1) ?? file.path, children: [], file }
    nodes[parent].children.push(id)
  }
  return nodes
}
