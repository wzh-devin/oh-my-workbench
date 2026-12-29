package agent

import (
	"errors"
	"fmt"
)

var (
	ErrProviderNameExists       = errors.New("服务商名称已存在，请使用其他名称")
	ErrCodexDeviceExpired       = errors.New("Codex 设备授权已过期，请重新登录")
	ErrCodexDeviceDisabled      = errors.New("请在 ChatGPT 安全设置中启用 Codex 设备码授权后重试")
	ErrCodexReauth              = errors.New("Codex 授权已失效，请在「模型设置」中重新登录")
	ErrCodexUnavailable         = errors.New("暂时无法访问 Codex 授权服务，请重试")
	ErrModelValidation          = errors.New("部分模型未通过文本生成验证，请检查连接和模型访问权限后重试")
	ErrNotImplemented           = errors.New("模型配置业务尚未实现")
	ErrInvalid                  = errors.New("模型配置请求无效")
	ErrNotFound                 = errors.New("模型配置不存在")
	ErrConflict                 = errors.New("模型配置已变化或重复，请重新加载后重试")
	ErrUnavailable              = errors.New("模型运行服务暂不可用，请稍后重试")
	ErrSessionInvalid           = errors.New("会话请求无效")
	ErrSessionWorkspaceRequired = errors.New("请选择可用的工作区，或先创建工作区")
	ErrSessionUnavailable       = errors.New("会话服务暂时不可用，请稍后重试")
	ErrSessionNotFound          = errors.New("会话不存在")
	ErrSessionNotArchived       = errors.New("请先将会话移入归档桶，再执行永久删除")
	ErrSessionBusy              = errors.New("当前会话正在生成，请稍后重试")
	ErrSessionConflict          = errors.New("请求键已用于其他消息")
	ErrPlanUnavailable          = errors.New("这份计划已失效，请重新生成计划")
	ErrPlanDecisionRequired     = errors.New("请先确认计划或返回聊天")
	ErrChatModelUnavailable     = errors.New("请选择已验证且可用的模型")
)

// ModelValidationError 只包含用户输入的模型标识，不透出上游错误或凭据。
type ModelValidationError struct{ ModelID string }

// Error 指明验证失败的模型，避免在错误提示中暴露上游请求内容。
func (e ModelValidationError) Error() string {
	return fmt.Sprintf("模型「%.80s」未通过文本生成验证，请检查连接和模型访问权限后重试", e.ModelID)
}
func (e ModelValidationError) Unwrap() error { return ErrModelValidation }
