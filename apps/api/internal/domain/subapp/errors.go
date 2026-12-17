package subapp

import "errors"

var (
	ErrHealthCheck          = errors.New("服务就绪检查失败，请检查数据库连通性、运行配置及健康检查路径")
	ErrDeploymentCredential = errors.New("部署凭据无效或已撤销")
	ErrInvalid              = errors.New("请求无效")
	ErrNotFound             = errors.New("应用或版本不存在")
	ErrConflict             = errors.New("应用状态已变化，请刷新后重试")
	ErrSlugTaken            = errors.New("该子域名已被使用")
	ErrSlugReserved         = errors.New("该子域名为保留名称")
	ErrArchiveInvalid       = errors.New("release 包格式无效，需要 .zip 或 .tar.gz")
	ErrArchiveTooLarge      = errors.New("release 包超出大小或文件数量限制")
	ErrManifestMissing      = errors.New("release 包根目录缺少 manifest.json")
	ErrManifestInvalid      = errors.New("manifest.json 无效")
	ErrComponentsPending    = errors.New("组件包仅支持上传和检查，尚未开放部署")
	ErrRuntimeUnavailable   = errors.New("服务器未配置 Deno 运行环境")
	ErrConfigIncomplete     = errors.New("配置不完整")
	ErrDatabaseURL          = errors.New("数据库地址格式无效，需要 postgres:// 或 postgresql://")
	ErrDatabaseConnect      = errors.New("无法连接数据库")
	ErrNotDeployed          = errors.New("应用尚未部署")
	ErrDraining             = errors.New("应用正在切换版本，请稍后重试")
	ErrStopped              = errors.New("应用已停用")
	ErrGatewayDisabled      = errors.New("未配置子应用域名 SUB_APP_DOMAIN")
	ErrCodeExpired          = errors.New("授权码无效或已过期")
)
