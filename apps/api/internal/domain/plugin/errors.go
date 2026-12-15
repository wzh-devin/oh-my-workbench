package plugin

import "errors"

var (
	ErrInvalid           = errors.New("插件请求无效")
	ErrNotFound          = errors.New("插件或来源不存在")
	ErrConflict          = errors.New("插件状态已变化，请刷新后重试")
	ErrPreviewExpired    = errors.New("安装预览已过期，请重新预览")
	ErrUnsupportedHost   = errors.New("目前只支持 GitHub 公开仓库")
	ErrSourceUnreachable = errors.New("无法读取来源仓库，请检查地址或网络代理")
	ErrPackageInvalid    = errors.New("插件包格式无效")
	ErrPackageTooLarge   = errors.New("插件包超出大小或文件数量限制")
	ErrDigestMismatch    = errors.New("插件内容与声明的摘要不一致")
	ErrNothingToInstall  = errors.New("没有可安装的组件")
	ErrSkillExists       = errors.New("同名本地技能已存在")
	ErrHomeUnavailable   = errors.New("Agent 主目录服务不可用")
	ErrBlockedAddress    = errors.New("目标地址不在允许范围内")
	ErrConnection        = errors.New("无法连接 MCP 服务")
	ErrCredential        = errors.New("凭据无效或缺失")
	ErrSecretInManifest  = errors.New("清单包含明文凭据，已拒绝导入")
)
