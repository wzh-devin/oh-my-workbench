package sandbox

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
)

var (
	// ErrInvalidWorkspace 表示工作区 ID 或目录键非法，拒绝拼接挂载路径。
	ErrInvalidWorkspace = errors.New("sandbox: invalid workspace id or root key")
	// ErrExecutorNotReady indicates that the executor did not confirm the lease.
	ErrExecutorNotReady = errors.New("sandbox: executor did not become ready in time")
)

// SkillHomeDir mirrors the installed plugin releases and local skill revisions of OMW_HOME inside every sandbox,
// read-only, so a home-relative release root maps to SkillHomeDir/<root>.
const SkillHomeDir = protocol.SkillHomeDir

// Endpoint 描述一个已就绪的工作区沙箱连接信息与租约快照。
type Endpoint struct {
	Ref          protocol.Ref `json:"-"`
	environment  [32]byte
	WorkspaceID  string
	ContainerID  string
	BaseURL      string
	Token        string
	CreatedAt    time.Time
	LastActiveAt time.Time
}

// AcquireOptions 指定按需获取或拉起沙箱所需的参数。
type AcquireOptions struct {
	Environment protocol.Environment
	WorkspaceID string // 工作区唯一 ID
	RootKey     string // 对应 workspaces_data 下的单工作区子目录名，例如 ws_123
}

// ImageCatalog lists the default image first and includes registration metadata for custom images.
type ImageCatalog struct {
	Images  []string              `json:"images"`
	Managed []protocol.ImageGrant `json:"managed"`
}

// Provider 定义沙箱算力提供方的策略接口，隔离底层容器引擎与上层业务调度。
type Provider interface {
	// Images returns the operator-approved toolchains, default first.
	Images(context.Context) (ImageCatalog, error)
	// ReleaseInstance retires only the generation explicitly selected by its owner.
	ReleaseInstance(context.Context, string, string) error
	// Acquire 获取工作区对应的活跃沙箱；不存在时按需拉起并等待就绪，存在时自动续期。
	Acquire(ctx context.Context, opts AcquireOptions) (*Endpoint, error)
	// Active returns an existing endpoint without provisioning a sandbox or extending its idle lease.
	Active(workspaceID string) (Endpoint, bool)
	// Touch 刷新指定工作区沙箱的最后活跃时间，防止长命令执行期间被空闲回收。
	Touch(workspaceID string)
	// Release 显式停止并销毁指定工作区对应的沙箱容器。
	Release(ctx context.Context, workspaceID string) error
	// ReapOrphans 清理上次进程异常退出后残留的受管孤儿容器，返回清理数量。
	ReapOrphans(ctx context.Context) (int, error)
	// StartGC 启动后台空闲 TTL 回收循环，随 ctx 取消退出。
	StartGC(ctx context.Context)
	// Close 关闭 Provider 并销毁当前持有的全部活跃沙箱。
	Close(ctx context.Context) error
}

// WorkspaceEnvironment reads only the active environment field. Legacy image placeholders were never applied.
func WorkspaceEnvironment(raw []byte) (protocol.Environment, error) {
	var config struct {
		Environment protocol.Environment `json:"environment"`
	}
	if len(raw) == 0 {
		return config.Environment, nil
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		return protocol.Environment{}, err
	}
	return config.Environment, nil
}
