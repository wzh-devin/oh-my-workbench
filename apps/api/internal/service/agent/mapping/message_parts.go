package mapping

import (
	"encoding/json"
	"errors"
	"fmt"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
)

type storedPart struct {
	Type string  `json:"type"`
	Text *string `json:"text"`
	Name string  `json:"name"`
	Href string  `json:"href"`
}

type storedContent struct {
	SchemaVersion int          `json:"schemaVersion"`
	Parts         []storedPart `json:"parts"`
}

// TextContent 将纯文本封装为持久化消息的 JSONB 内容结构。
func TextContent(text string) (json.RawMessage, error) {
	return json.Marshal(storedContent{
		SchemaVersion: 1,
		Parts:         []storedPart{{Type: agent_domain.PartTypeText, Text: &text}},
	})
}

// parseParts 校验并解析持久化的消息内容 JSONB。
func parseParts(raw json.RawMessage) ([]storedPart, error) {
	var content storedContent
	if err := json.Unmarshal(raw, &content); err != nil {
		return nil, fmt.Errorf("解析消息内容：%w", err)
	}
	if content.SchemaVersion != 1 {
		return nil, fmt.Errorf("不支持的消息内容版本 %d", content.SchemaVersion)
	}
	if content.Parts == nil {
		return nil, errors.New("消息内容缺少 parts 数组")
	}
	return content.Parts, nil
}

// messageParts 将持久化消息内容投影为前端可展示的片段列表（由 goverter 调用）。
func messageParts(raw json.RawMessage) ([]agent_resp.MessagePartResponse, error) {
	parts, err := parseParts(raw)
	if err != nil {
		return nil, err
	}
	result := make([]agent_resp.MessagePartResponse, len(parts))
	for i, part := range parts {
		switch part.Type {
		case agent_domain.PartTypeText:
			result[i] = agent_resp.MessagePartResponse{Type: part.Type, Text: part.Text}
		case agent_domain.PartTypeTextFile:
			result[i] = agent_resp.MessagePartResponse{Type: part.Type, Name: part.Name, Text: part.Text}
		case agent_domain.PartTypePageReference:
			result[i] = agent_resp.MessagePartResponse{Type: part.Type, Name: part.Name, Text: part.Text, Href: part.Href}
		default:
			return nil, fmt.Errorf("消息片段 %d 的类型 %q 不受支持", i, part.Type)
		}
	}
	return result, nil
}

// ContextParts 将持久化消息内容转换为发送给 Node Runtime 的文本上下文片段。
func ContextParts(raw json.RawMessage) ([]agent_dto.ContextPart, error) {
	parts, err := parseParts(raw)
	if err != nil {
		return nil, err
	}
	result := make([]agent_dto.ContextPart, len(parts))
	for i, part := range parts {
		text := ""
		if part.Text != nil {
			text = *part.Text
		}
		switch part.Type {
		case agent_domain.PartTypeText:
			result[i] = agent_dto.ContextPart{Type: agent_domain.PartTypeText, Text: text}
		case agent_domain.PartTypeTextFile:
			result[i] = agent_dto.ContextPart{Type: agent_domain.PartTypeText, Text: "文件 " + part.Name + ":\n" + text}
		case agent_domain.PartTypePageReference:
			result[i] = agent_dto.ContextPart{Type: agent_domain.PartTypeText, Text: "页面引用 " + part.Name + ": " + part.Href}
		default:
			return nil, fmt.Errorf("消息片段 %d 的类型 %q 不受支持", i, part.Type)
		}
	}
	return result, nil
}
