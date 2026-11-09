package app

import (
	"context"
	"fmt"

	agentservice "github.com/devin/oh-my-workbench/api/internal/modules/agent/service"
	assetrepo "github.com/devin/oh-my-workbench/api/internal/modules/assets/repository"
	assetservice "github.com/devin/oh-my-workbench/api/internal/modules/assets/service"
	authrepo "github.com/devin/oh-my-workbench/api/internal/modules/auth/repository"
	authservice "github.com/devin/oh-my-workbench/api/internal/modules/auth/service"
	mailrepo "github.com/devin/oh-my-workbench/api/internal/modules/mail/repository"
	mailservice "github.com/devin/oh-my-workbench/api/internal/modules/mail/service"
	noterepo "github.com/devin/oh-my-workbench/api/internal/modules/notes/repository"
	noteservice "github.com/devin/oh-my-workbench/api/internal/modules/notes/service"
	settingsrepo "github.com/devin/oh-my-workbench/api/internal/modules/settings/repository"
	settingsservice "github.com/devin/oh-my-workbench/api/internal/modules/settings/service"
	todorepo "github.com/devin/oh-my-workbench/api/internal/modules/todos/repository"
	todoservice "github.com/devin/oh-my-workbench/api/internal/modules/todos/service"
	workbenchrepo "github.com/devin/oh-my-workbench/api/internal/modules/workbench/repository"
	workbenchservice "github.com/devin/oh-my-workbench/api/internal/modules/workbench/service"
	"github.com/devin/oh-my-workbench/api/internal/platform/agentruntime"
	"github.com/devin/oh-my-workbench/api/internal/platform/outbound"
	redis "github.com/redis/go-redis/v9"
	"gorm.io/gorm"
)

// Services 集中保存应用已创建的业务依赖，供路由注册和后台任务使用。
type Services struct {
	Auth      *authservice.Service
	Notes     *noteservice.Service
	Todos     *todoservice.Service
	Workbench *workbenchservice.Service
	Mail      *mailservice.Service
	Proxies   *settingsservice.ProxyService
	System    *settingsservice.SystemService
	Models    *settingsservice.ModelService
	Assets    *assetservice.Service
	Agent         *agentservice.Service
	runtimeClient *agentruntime.Client
	routes *outbound.Routes
}

// newServices 按依赖顺序装配服务；构造失败时释放已创建的出站连接池。
func newServices(ctx context.Context, db *gorm.DB, rdb *redis.Client, agentRuntimeAddr string) (*Services, error) {
	repository := settingsrepo.NewRepository(db)
	system := settingsservice.NewSystemService(repository)
	runtime, err := system.Initialize(ctx)
	if err != nil {
		return nil, fmt.Errorf("初始化系统配置: %w", err)
	}
	proxies, err := settingsservice.NewProxyService(settingsrepo.NewProxyRepository(db), runtime.CredentialEncryptionKey)
	if err != nil {
		return nil, fmt.Errorf("创建代理服务: %w", err)
	}
	models, err := settingsservice.NewModelService(repository, authrepo.NewRepository(db, rdb), runtime.CredentialEncryptionKey)
	if err != nil {
		return nil, fmt.Errorf("创建模型服务: %w", err)
	}
	routes := outbound.NewRoutes(proxies.ProxyURL, nil)
	mailbox, err := mailservice.NewService(mailrepo.NewRepository(db, rdb), mailservice.Options{
		Routes: routes, EncryptionKey: runtime.MailEncryptionKey,
		VAPIDPublicKey: runtime.VAPIDPublicKey, VAPIDPrivateKey: runtime.VAPIDPrivateKey,
		VAPIDSubject: runtime.PushSubject, PushSubject: system.PushSubject,
	})
	if err != nil {
		routes.Close()
		return nil, fmt.Errorf("创建邮箱服务: %w", err)
	}
	assets, err := assetservice.NewService(assetrepo.NewRepository(db), assetservice.Options{
		EncryptionKey: runtime.CredentialEncryptionKey,
		ConverterURL:  runtime.ConverterURL, ConverterAddress: system.ConverterURL,
		Routes: routes,
	})
	if err != nil {
		routes.Close()
		return nil, fmt.Errorf("创建资产服务: %w", err)
	}
	runtimeClient, err := agentruntime.NewClient(agentRuntimeAddr)
	if err != nil {
		routes.Close()
		return nil, fmt.Errorf("创建 Agent Runtime 客户端: %w", err)
	}
	account := authservice.NewService(authrepo.NewRepository(db, rdb), runtime.JWTSecret)
	return &Services{
		Auth:      account,
		Notes:     noteservice.NewService(noterepo.NewRepository(db, rdb), account, noteservice.KeyFile),
		Todos:     todoservice.NewService(todorepo.NewRepository(db)),
		Workbench: workbenchservice.NewService(workbenchrepo.NewRepository(db)),
		Mail:      mailbox,
		Proxies:   proxies,
		System:    system,
		Models:    models,
		Assets:    assets,
		Agent:         agentservice.NewService(models, runtimeClient),
		runtimeClient: runtimeClient,
		routes:    routes,
	}, nil
}

// Close 在 HTTP 和后台任务退出后释放共享出站连接池；数据库和 Redis 由 Run 关闭。
func (s *Services) Close() {
	if s.routes != nil {
		s.routes.Close()
	}
	if s.runtimeClient != nil {
		_ = s.runtimeClient.Close()
	}
}
