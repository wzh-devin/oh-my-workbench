import { useId, useLayoutEffect, useRef } from "react"
import { useTree } from "@headless-tree/react"
import {
  hotkeysCoreFeature,
  selectionFeature,
  syncDataLoaderFeature,
} from "@headless-tree/core"
import { Tree, TreeItem, TreeItemLabel } from "@/components/reui/tree"
import { FileTypeIcon } from "@/components/shared/file-type-icon"
import {
  buildFileTree,
  type FileTreeEntry,
  type FileTreeNode,
} from "./agent-file-tree-data"

/** 变更文件复用原生树选择与键盘能力，目录只控制展开，不改变当前Diff。 */
export function AgentFileTree({
  files,
  selectedPath,
  onSelect,
  label,
}: {
  files: FileTreeEntry[]
  selectedPath: string | undefined
  onSelect: (path: string) => void
  label: string
}) {
  const labelId = useId()
  const nodes = buildFileTree(files)
  const surface = useRef<HTMLDivElement>(null)
  const lastExpansion = useRef<string | null>(null)
  const tree = useTree<FileTreeNode>({
    rootItemId: "root",
    initialState: {
      expandedItems: Object.keys(nodes).filter((id) => !nodes[id].file),
      focusedItem:
        selectedPath && nodes[`file:${selectedPath}`]
          ? `file:${selectedPath}`
          : undefined,
    },
    state: {
      selectedItems:
        selectedPath && nodes[`file:${selectedPath}`]
          ? [`file:${selectedPath}`]
          : [],
    },
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => !item.getItemData().file,
    dataLoader: {
      getItem: (id) => nodes[id] ?? nodes.root,
      getChildren: (id) => nodes[id]?.children ?? [],
    },
    onPrimaryAction: (item) => {
      const file = item.getItemData().file
      if (file) onSelect(file.path)
    },
    features: [syncDataLoaderFeature, hotkeysCoreFeature, selectionFeature],
  })
  const expansion = tree.getState().expandedItems?.join("|") ?? ""
  useLayoutEffect(() => {
    const previous = lastExpansion.current
    lastExpansion.current = expansion
    if (previous === null || previous === expansion) return
    const animation = surface.current?.animate(
      [{ opacity: 0.7 }, { opacity: 1 }],
      {
        duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 150
          : 200,
        easing: "cubic-bezier(0.22,1,0.36,1)",
      }
    )
    return () => animation?.cancel()
  }, [expansion])
  return (
    <div ref={surface} className="min-w-0">
      <span id={labelId} className="sr-only">
        {label}
      </span>
      <Tree
        tree={tree}
        indent={12}
        aria-labelledby={labelId}
        className="min-w-0"
      >
        {tree.getItems().map((item) => {
          const node = item.getItemData()
          return (
            <TreeItem
              key={item.getId()}
              item={item}
              type="button"
              className="w-full min-w-0 text-left"
              title={node.file?.path ?? node.name}
            >
              <TreeItemLabel className="min-w-0">
                {node.file && (
                  <FileTypeIcon file={{ name: node.file.path, type: "" }} />
                )}
                <span className="min-w-0 flex-1 truncate">{node.name}</span>
                {node.file && (
                  <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums">
                    {(node.file.additions ?? 0) > 0 && (
                      <span className="text-green-600 dark:text-green-400">
                        +{node.file.additions}
                      </span>
                    )}
                    {(node.file.deletions ?? 0) > 0 && (
                      <span className="text-red-600 dark:text-red-400">
                        -{node.file.deletions}
                      </span>
                    )}
                  </span>
                )}
              </TreeItemLabel>
            </TreeItem>
          )
        })}
      </Tree>
    </div>
  )
}
