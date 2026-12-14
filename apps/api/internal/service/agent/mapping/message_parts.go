package mapping

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"unicode/utf8"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
)

// StoredPart 表示持久化在消息 JSONB 中的单个有序片段（文本、附件、页面引用或工具调用）。
type StoredPart struct {
	SHA256     string  `json:"sha256,omitempty"`
	AppID      string  `json:"appId,omitempty"`
	Type       string  `json:"type"`
	Text       *string `json:"text,omitempty"`
	Name       string  `json:"name,omitempty"`
	Path       string  `json:"path,omitempty"`
	Href       string  `json:"href,omitempty"`
	MediaType  string  `json:"mediaType,omitempty"`
	Size       int64   `json:"size,omitempty"`
	ToolCallID string  `json:"toolCallId,omitempty"`
	ToolName   string  `json:"toolName,omitempty"`
	PlanStep   int     `json:"planStep,omitempty"`
	ArgsJSON   string  `json:"argsJson,omitempty"`
	Output     string  `json:"output,omitempty"`
	IsError    bool    `json:"isError,omitempty"`
	Status     string  `json:"status,omitempty"`
}

type storedContent struct {
	SchemaVersion int          `json:"schemaVersion"`
	DurationMs    int64        `json:"durationMs,omitempty"`
	Parts         []StoredPart `json:"parts"`
}

// TextContent 将纯文本封装为持久化消息的 JSONB 内容结构。
func TextContent(text string) (json.RawMessage, error) {
	return json.Marshal(storedContent{
		SchemaVersion: 1,
		Parts:         []StoredPart{{Type: agent_domain.PartTypeText, Text: &text}},
	})
}

// UserContent stores structured references and the upload digest so a follow-up can verify the same file.
func UserContent(text string, attachments []agent_req.MessageAttachmentRequest) (json.RawMessage, error) {
	parts := make([]StoredPart, 0, 1+len(attachments))
	trimmed := strings.TrimSpace(text)
	if trimmed != "" {
		t := trimmed
		parts = append(parts, StoredPart{Type: agent_domain.PartTypeText, Text: &t})
	}
	for _, att := range attachments {
		switch att.Kind {
		case agent_domain.AttachmentKindPage, agent_domain.AttachmentKindApp:
			parts = append(parts, StoredPart{
				Type:  agent_domain.PartTypePageReference,
				Name:  att.Name,
				Href:  att.Href,
				AppID: att.AppID,
			})
		case agent_domain.AttachmentKindFile:
			var inlineText *string
			if att.Path == "" && att.Content != "" {
				c := att.Content
				inlineText = &c
			}
			parts = append(parts, StoredPart{
				Type:      agent_domain.PartTypeFile,
				SHA256:    att.SHA256,
				Name:      att.Name,
				Path:      att.Path,
				MediaType: att.MediaType,
				Size:      att.Size,
				Text:      inlineText,
			})
		}
	}
	return json.Marshal(storedContent{
		SchemaVersion: 1,
		Parts:         parts,
	})
}

// AssistantContent 将按时间顺序排列的助手消息片段（中间文本、工具调用、最终回复）与执行耗时封装为持久化 JSONB。
func AssistantContent(parts []StoredPart, durationMs int64) (json.RawMessage, error) {
	if parts == nil {
		parts = []StoredPart{}
	}
	if durationMs < 0 {
		durationMs = 0
	}
	return json.Marshal(storedContent{
		SchemaVersion: 1,
		DurationMs:    durationMs,
		Parts:         parts,
	})
}

// parseContent 校验并解析持久化的消息内容 JSONB。
func parseContent(raw json.RawMessage) (storedContent, error) {
	var content storedContent
	if err := json.Unmarshal(raw, &content); err != nil {
		return storedContent{}, fmt.Errorf("解析消息内容：%w", err)
	}
	if content.SchemaVersion != 1 {
		return storedContent{}, fmt.Errorf("不支持的消息内容版本 %d", content.SchemaVersion)
	}
	if content.Parts == nil {
		return storedContent{}, errors.New("消息内容缺少 parts 数组")
	}
	return content, nil
}

// messageDurationMs 提取持久化消息中记录的 Run 执行耗时（毫秒），旧消息缺省返回 0。
func messageDurationMs(raw json.RawMessage) int64 {
	content, err := parseContent(raw)
	if err != nil {
		return 0
	}
	return content.DurationMs
}

// messageParts 将持久化消息内容投影为前端可展示的片段列表（由 goverter 调用）。
func messageParts(raw json.RawMessage) ([]agent_resp.MessagePartResponse, error) {
	content, err := parseContent(raw)
	if err != nil {
		return nil, err
	}
	return ProjectMessageParts(content.Parts)
}

// ProjectMessageParts 将有序片段转换为活动快照和历史消息共用的公开格式。
func ProjectMessageParts(parts []StoredPart) ([]agent_resp.MessagePartResponse, error) {
	result := make([]agent_resp.MessagePartResponse, len(parts))
	for i, part := range parts {
		switch part.Type {
		case agent_domain.PartTypeText:
			result[i] = agent_resp.MessagePartResponse{Type: part.Type, Text: part.Text}
		case agent_domain.PartTypeFile:
			result[i] = agent_resp.MessagePartResponse{
				Type:      part.Type,
				Name:      part.Name,
				Path:      part.Path,
				MediaType: part.MediaType,
				Size:      part.Size,
				Text:      part.Text,
			}
		case agent_domain.PartTypeTextFile:
			result[i] = agent_resp.MessagePartResponse{Type: part.Type, Name: part.Name, Text: part.Text}
		case agent_domain.PartTypePageReference:
			result[i] = agent_resp.MessagePartResponse{Type: part.Type, Name: part.Name, Text: part.Text, Href: part.Href}
		case agent_domain.PartTypeToolCall:
			result[i] = agent_resp.MessagePartResponse{
				Type:       part.Type,
				ToolCallID: part.ToolCallID,
				ToolName:   part.ToolName,
				PlanStep:   part.PlanStep,
				ArgsJSON:   part.ArgsJSON,
				Output:     part.Output,
				IsError:    part.IsError,
				Status:     part.Status,
			}
		default:
			return nil, fmt.Errorf("消息片段 %d 的类型 %q 不受支持", i, part.Type)
		}
	}
	return result, nil
}

// AssistantFinalText 读取最后一段正文，和聊天页面展示的最终回复保持一致。
func AssistantFinalText(raw json.RawMessage) (string, error) {
	content, err := parseContent(raw)
	if err != nil {
		return "", err
	}
	if n := len(content.Parts); n > 0 {
		part := content.Parts[n-1]
		if part.Type == agent_domain.PartTypeText && part.Text != nil {
			return *part.Text, nil
		}
	}
	return "", nil
}

// 历史工具调用送入上下文时的摘录上限：输出保留头尾，命令结果的结尾通常包含退出状态与错误。
const (
	contextToolArgsBytes       = 2 << 10
	contextToolOutputHeadBytes = 3 << 10
	contextToolOutputTailBytes = 1 << 10
)

// excerpt 在字节上限内保留文本头部与可选尾部，按 UTF-8 字符边界截断并注明省略的字节数。
func excerpt(value string, head, tail int) string {
	if len(value) <= head+tail {
		return value
	}
	start := value[:head]
	for !utf8.ValidString(start) {
		start = start[:len(start)-1]
	}
	end := ""
	if tail > 0 {
		end = value[len(value)-tail:]
		for !utf8.ValidString(end) {
			end = end[1:]
		}
	}
	return fmt.Sprintf("%s\n…[%d bytes omitted]…\n%s", start, len(value)-len(start)-len(end), end)
}

// ContextParts preserves app and file references independently of the untrusted model-facing text.
func ContextParts(raw json.RawMessage) ([]agent_dto.ContextPart, error) {
	content, err := parseContent(raw)
	if err != nil {
		return nil, err
	}
	parts := content.Parts
	result := make([]agent_dto.ContextPart, 0, len(parts))
	for i, part := range parts {
		text := ""
		if part.Text != nil {
			text = *part.Text
		}
		switch part.Type {
		case agent_domain.PartTypeText:
			result = append(result, agent_dto.ContextPart{Type: agent_domain.PartTypeText, Text: text})
		case agent_domain.PartTypeFile:
			result = append(result, agent_dto.ContextPart{
				Type: agent_domain.PartTypeText, Text: formatFileContextPrompt(part),
				File: &agent_dto.ContextFile{Name: part.Name, Path: part.Path, MediaType: part.MediaType, Size: part.Size, SHA256: part.SHA256, Content: text},
			})
		case agent_domain.PartTypeTextFile:
			result = append(result, agent_dto.ContextPart{Type: agent_domain.PartTypeText, Text: "File " + part.Name + ":\n" + text})
		case agent_domain.PartTypePageReference:
			if part.AppID != "" {
				result = append(result, agent_dto.ContextPart{Type: agent_domain.PartTypeText, AppID: part.AppID, Text: fmt.Sprintf("@%s (appId=%s)", part.Name, part.AppID)})
			} else {
				result = append(result, agent_dto.ContextPart{Type: agent_domain.PartTypeText, Text: "Page reference " + part.Name + ": " + part.Href})
			}
		case agent_domain.PartTypeToolCall:
			// 历史工具轨迹让后续轮次知道读过、改过和运行过什么；参数与输出只取有界摘录，
			// 完整内容仍只用于界面回放，送入模型多少由 Runtime 按上下文预算决定。
			result = append(result, agent_dto.ContextPart{
				Type:       agent_domain.PartTypeToolCall,
				ToolName:   part.ToolName,
				ArgsJSON:   excerpt(part.ArgsJSON, contextToolArgsBytes, 0),
				Output:     excerpt(part.Output, contextToolOutputHeadBytes, contextToolOutputTailBytes),
				IsError:    part.IsError,
				ToolStatus: part.Status,
			})
		default:
			return nil, fmt.Errorf("消息片段 %d 的类型 %q 不受支持", i, part.Type)
		}
	}
	return result, nil
}

// formatFileContextPrompt 将结构化文件附件转换为模型可读的上下文指引（前端气泡不展示此段）。
func formatFileContextPrompt(part StoredPart) string {
	if part.Path != "" {
		ext := strings.ToLower(filepath.Ext(part.Name))
		switch {
		case strings.HasPrefix(strings.ToLower(part.MediaType), "image/") ||
			ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".webp" || ext == ".gif":
			return fmt.Sprintf("The user uploaded an image: %s\nWorkspace path: %s", part.Name, part.Path)
		case ext == ".docx" || ext == ".xlsx" || ext == ".pptx" || ext == ".pdf":
			return fmt.Sprintf("The user uploaded a document: %s\nWorkspace path: %s\nUse read to inspect the document.", part.Name, part.Path)
		default:
			return fmt.Sprintf("The user uploaded a file: %s\nWorkspace path: %s\nUse read to inspect the file.", part.Name, part.Path)
		}
	}
	if part.Text != nil && *part.Text != "" {
		return "File " + part.Name + ":\n" + *part.Text
	}
	return "The user uploaded an attachment: " + part.Name
}
