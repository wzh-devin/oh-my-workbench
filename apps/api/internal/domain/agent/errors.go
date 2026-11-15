package agent

import "errors"

var (
	ErrNotImplemented = errors.New("模型配置业务尚未实现")
	ErrInvalid        = errors.New("模型配置请求无效")
	ErrNotFound       = errors.New("模型配置不存在")
	ErrConflict       = errors.New("模型配置已变化或存在关联，请刷新后重试")
	ErrUnavailable    = errors.New("模型运行服务暂不可用，请稍后重试")
)
