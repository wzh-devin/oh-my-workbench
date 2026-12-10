import { useState, type RefObject } from "react"
import { InputGroup } from "@/components/ui/input-group"
import {
  EDITOR_MODE,
  type EditorMode,
} from "./markdown-editor-layout"
import {
  SourceMarkdownEditor,
  type SourceMarkdownEditorProps,
} from "./source-markdown-editor"
import { MarkdownPreview } from "./markdown-preview"

const STORAGE_KEY = "workbench.notes.editorMode"

function readStoredMode(): EditorMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (
      saved === EDITOR_MODE.WRITE ||
      saved === EDITOR_MODE.SPLIT ||
      saved === EDITOR_MODE.PREVIEW
    ) {
      return saved
    }
  } catch {
    // 忽略隐私模式或存储受限错误，回退默认编辑模式。
  }
  return EDITOR_MODE.WRITE
}

/** 支持编辑、分栏实时预览与阅读预览三种模式，默认记忆上次偏好。 */
export function MarkdownEditor(
  props: Omit<
    SourceMarkdownEditorProps,
    "previewPane" | "mode" | "onModeChange"
  > & {
    textareaRef?: RefObject<HTMLTextAreaElement | null>
  }
) {
  const [composing, setComposing] = useState(false)
  const [storedMode, setStoredMode] = useState<EditorMode>(readStoredMode)
  const mode = props.readOnly ? EDITOR_MODE.PREVIEW : storedMode

  const handleModeChange = (next: EditorMode) => {
    setStoredMode(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // 忽略存储写入异常。
    }
  }

  return (
    <InputGroup
      // 单个格式按钮不可用不代表整篇文档被禁用。
      className="@container min-h-0 flex-1 items-stretch bg-card has-disabled:bg-card has-disabled:opacity-100 dark:bg-card dark:has-disabled:bg-card"
      aria-label="Markdown 编辑器"
    >
      <SourceMarkdownEditor
        {...props}
        mode={mode}
        onModeChange={handleModeChange}
        onComposition={(active) => {
          setComposing(active)
          props.onComposition(active)
        }}
        previewPane={
          <MarkdownPreview markdown={props.value} active={!composing} live />
        }
      />
    </InputGroup>
  )
}
