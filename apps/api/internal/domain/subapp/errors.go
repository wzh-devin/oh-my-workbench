package subapp

import (
	"errors"
	"fmt"
)

// ProbeError identifies the upstream that blocked publication without retaining the response body.
type ProbeError struct {
	Host, Path string
	Status     int
	Reason     string
}

// Error reports only routing metadata and a controlled diagnostic.
func (e *ProbeError) Error() string {
	status := ""
	if e.Status != 0 {
		status = fmt.Sprintf(" · HTTP %d", e.Status)
	}
	return fmt.Sprintf("健康检查 GET %s%s%s · %s", e.Host, e.Path, status, e.Reason)
}

// Unwrap preserves the common health failure classification during rollback.
func (e *ProbeError) Unwrap() error { return ErrHealthCheck }

var (
	ErrHealthCheck          = errors.New("服务就绪检查失败，请检查数据库连通性、运行配置及健康检查路径")
	ErrDeploymentCredential = errors.New("部署凭据无效或已撤销")
	ErrInvalid              = errors.New("请求无效")
	ErrNotFound             = errors.New("应用或版本不存在")
	ErrConflict             = errors.New("应用状态已变化，请刷新后重试")
	ErrVersionTaken         = errors.New("版本号已被使用，请选择其他版本号")
	ErrWorkspaceDraft       = errors.New("当前工作区已有同标识项目，请在原目录继续开发")
	ErrWorkspaceBuilder     = errors.New("未配置工作区容器构建节点或镜像仓库")
	ErrWorkspaceSource      = errors.New("请完成应用入口文件并检查项目配置")
	ErrWorkspaceBuild       = errors.New("工作区容器构建失败")
	ErrSlugTaken            = errors.New("该子域名已被使用")
	ErrSlugReserved         = errors.New("该子域名为保留名称")
	ErrArchiveInvalid       = errors.New("部署包格式无效，需要 .zip 或 .tar.gz")
	ErrArchiveTooLarge      = errors.New("部署包超出大小或文件数量限制")
	ErrManifestMissing      = errors.New("部署包根目录缺少 manifest.json")
	ErrManifestInvalid      = errors.New("manifest.json 无效")
	ErrComponentsPending    = errors.New("部署执行器或网关尚未就绪，请检查服务配置后重试")
	ErrCatalog              = errors.New("应用目录或制品暂不可用，请稍后重试")
	ErrConfigIncomplete     = errors.New("配置不完整")
	ErrNotDeployed          = errors.New("应用尚未部署")
	ErrDraining             = errors.New("应用正在切换版本，请稍后重试")
	ErrStopped              = errors.New("应用已停用")
	ErrGatewayDisabled      = errors.New("未配置子应用域名 SUB_APP_DOMAIN")
	ErrCodeExpired          = errors.New("授权码无效或已过期")
)
