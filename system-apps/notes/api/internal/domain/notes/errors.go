package notes

import "errors"

var (
	ErrRateLimited  = errors.New("验证次数过多，请稍后重试")
	ErrViewConflict = errors.New("视图已在其他位置更新，请重新加载后重试")
	ErrViewName     = errors.New("视图名称已存在")
	ErrLastView     = errors.New("至少保留一个视图")
	ErrInvalid      = errors.New("笔记内容或参数无效")
	ErrNotFound     = errors.New("笔记或笔记本不存在")
	ErrConflict     = errors.New("笔记已在其他位置更新，请比较后重试")
	ErrLocked       = errors.New("请先解锁笔记")
	ErrUnavailable  = errors.New("记事本密钥不可用，请恢复原密钥配置后重启服务")
)
