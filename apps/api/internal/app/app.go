package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/config"
	"github.com/devin/oh-my-workbench/api/internal/platform/agentruntime"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime"
	"github.com/devin/oh-my-workbench/api/internal/platform/cache"
	"github.com/devin/oh-my-workbench/api/internal/platform/database"
	"github.com/devin/oh-my-workbench/api/internal/platform/outbound"
	"github.com/devin/oh-my-workbench/api/internal/platform/sandbox"
	workbench_storage "github.com/devin/oh-my-workbench/api/internal/platform/workbench-storage"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	agent_service "github.com/devin/oh-my-workbench/api/internal/service/agent"
	agent_chat "github.com/devin/oh-my-workbench/api/internal/service/agent/chat"
	asset_service "github.com/devin/oh-my-workbench/api/internal/service/assets"
	"github.com/devin/oh-my-workbench/api/internal/service/gateway"
	mail_service "github.com/devin/oh-my-workbench/api/internal/service/mail"
	plugin_service "github.com/devin/oh-my-workbench/api/internal/service/plugin"
	settings_service "github.com/devin/oh-my-workbench/api/internal/service/settings"
	subapp_service "github.com/devin/oh-my-workbench/api/internal/service/subapp"
	workspace_service "github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"github.com/devin/oh-my-workbench/api/migrations"
)

// Run starts the platform after migrations and recovery, then drains workers on shutdown.
func Run() error {
	conf := config.Get()
	db, pool, err := database.InitDatabase(&conf)
	if err != nil {
		return err
	}
	defer pool.Close()
	if conf.PlatformOnly {
		err = migrations.Up(context.Background(), pool, migrations.PlatformOnly)
	} else {
		err = migrations.Up(context.Background(), pool)
	}
	if err != nil {
		return err
	}
	rdb, err := cache.InitRedis(&conf)
	if err != nil {
		return err
	}
	defer rdb.Close()
	repos := repository.New(db, rdb)
	runtimeClient, err := agentruntime.NewClient(agentruntime.SocketPath())
	if err != nil {
		return err
	}
	defer runtimeClient.Close()
	systemSettings := settings_service.NewSystemService(repos)
	systemSettings.PlatformOnly = conf.PlatformOnly
	runtime, err := systemSettings.Initialize(context.Background())
	if err != nil {
		return err
	}
	agentService, err := agent_service.NewService(repos, agent_service.Options{
		Runtime: runtimeClient, CredentialEncryptionKey: runtime.CredentialEncryptionKey,
	})
	if err != nil {
		return err
	}
	proxySettings, err := settings_service.NewProxyService(repos, runtime.CredentialEncryptionKey)
	if err != nil {
		return err
	}
	routes := outbound.NewRoutes(proxySettings.ProxyURL, nil)
	defer routes.Close()
	var business *legacyApps
	if !conf.PlatformOnly {
		business = &legacyApps{}
		business.mail, err = mail_service.NewService(repos, mail_service.Options{
			Routes: routes, EncryptionKey: runtime.MailEncryptionKey, VAPIDPublicKey: runtime.VAPIDPublicKey,
			VAPIDPrivateKey: runtime.VAPIDPrivateKey, VAPIDSubject: runtime.PushSubject, PushSubject: systemSettings.PushSubject,
		})
		if err != nil {
			return err
		}
		business.assets, err = asset_service.NewService(repos, asset_service.Options{
			EncryptionKey: runtime.CredentialEncryptionKey, ConverterURL: runtime.ConverterURL, Routes: routes,
			ConverterAddress: systemSettings.ConverterURL,
		})
		if err != nil {
			return err
		}
		repos.SystemSetting.OnProxyChange = repository.InvalidateMailLeases
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	var storageClient workspace_service.StorageClient
	if conf.WorkspaceStorageURL != "" && conf.WorkspaceStorageToken != "" {
		client, clientErr := workbench_storage.NewClient(workbench_storage.Config{
			BaseURL: conf.WorkspaceStorageURL,
			Token:   conf.WorkspaceStorageToken,
		})
		if clientErr != nil {
			stop()
			return clientErr
		}
		storageClient = client
	}
	var sandboxProvider sandbox.Provider
	if conf.SandboxProxyURL != "" && conf.HomeHostRoot != "" {
		provider, provErr := sandbox.NewDockerProxyProvider(sandbox.DockerProxyConfig{
			ProxyBaseURL:    conf.SandboxProxyURL,
			NetworkName:     conf.SandboxNetwork,
			Image:           conf.SandboxImage,
			HomeHostRoot:    conf.HomeHostRoot,
			PublishLoopback: conf.SandboxPublishLoopback,
		})
		if provErr != nil {
			stop()
			return provErr
		}
		reapCtx, cancelReap := context.WithTimeout(context.Background(), 10*time.Second)
		if reaped, reapErr := provider.ReapOrphans(reapCtx); reapErr != nil {
			slog.Warn("failed to reap orphan sandboxes on startup", "error", reapErr)
		} else if reaped > 0 {
			slog.Info("reaped orphan sandboxes on startup", "count", reaped)
		}
		cancelReap()
		sandboxProvider = provider
	}
	workspaceService := workspace_service.New(workspace_service.Options{
		Store:   repos,
		Storage: storageClient,
		Sandbox: sandboxProvider,
	})
	workspaceRuntime := agent_chat.WorkspaceRuntimeConfig{
		StorageBaseURL: conf.WorkspaceStorageURL,
		StorageToken:   conf.WorkspaceStorageToken,
		Storage:        storageClient,
		Sandbox:        sandboxProvider,
	}
	chatService := agent_chat.NewService(repos, agentService, runtimeClient).
		WithWorkspaceRuntime(workspaceRuntime).
		WithRunConcurrency(conf.AgentRunConcurrency)
	// Plugins need the agent home API, which only the API process may call with its own token.
	var pluginService *plugin_service.Service
	if conf.WorkspaceStorageURL != "" && conf.AgentHomeToken != "" {
		home, homeErr := workbench_storage.NewHomeClient(conf.WorkspaceStorageURL, conf.AgentHomeToken)
		if homeErr == nil {
			pluginService, homeErr = plugin_service.NewService(repos, plugin_service.Options{
				Home: home, Routes: routes, Allowed: conf.PluginAllowedNetworks, RootCAs: conf.PluginRootCAs, EncryptionKey: runtime.CredentialEncryptionKey,
			})
		}
		if homeErr != nil {
			stop()
			return homeErr
		}
		chatService.WithExtensions(pluginService)
		// Re-parsing reads installed files over the home API, so it runs beside startup instead of delaying it.
		go func() {
			if err := pluginService.RefreshParsed(ctx); err != nil {
				slog.Warn("plugin: failed to refresh parse results", "error", err)
			}
		}()
	}
	// 先收敛上一进程遗留的活动 Run，再开放 HTTP，避免新请求看到无人执行的 running 状态。
	if err := chatService.RecoverRuns(ctx); err != nil {
		return err
	}
	// Server apps share the Agent sandbox's docker-socket-proxy; without it only static apps can be deployed.
	var appRuntime *appruntime.Driver
	if conf.SandboxProxyURL != "" {
		if appRuntime, err = appruntime.New(appruntime.Config{
			ProxyURL: conf.SandboxProxyURL, Network: conf.SubAppNetwork, Image: conf.SubAppImage, HostRoot: conf.SubAppHostRoot,
			PublishLoopback: conf.SandboxPublishLoopback, User: fmt.Sprintf("%d:%d", os.Getuid(), os.Getgid()),
		}); err != nil {
			return err
		}
	}
	subApps, err := subapp_service.NewService(repos, subapp_service.Options{
		Root: conf.SubAppRoot, Domain: conf.SubAppDomain, Scheme: originScheme(conf.WorkbenchOrigin), EncryptionKey: runtime.CredentialEncryptionKey,
		Runtime: appRuntime, DeploymentCredentials: conf.SubAppCredentialRehearsal, Registry: appruntime.Registry{Repositories: conf.SubAppImageRepositories},
	})
	if err != nil {
		return err
	}
	appGateway, err := gateway.New(ctx, repos, subApps, gateway.Options{WorkbenchOrigin: conf.WorkbenchOrigin, Secure: conf.CookieSecure})
	if err != nil {
		return err
	}
	router, err := newRouter(repos, business, proxySettings, systemSettings, runtime.JWTSecret, agentService, chatService, workspaceService, pluginService, subApps, appGateway)
	if err != nil {
		return err
	}
	var workers sync.WaitGroup
	workers.Go(func() { chatService.Run(ctx) })
	if business != nil {
		workers.Go(func() { business.mail.Run(ctx) })
		workers.Go(func() { business.assets.Run(ctx) })
	}
	workers.Go(func() { subApps.RunHealthChecks(ctx) })
	workers.Go(func() { subApps.RunRuntime(ctx) })
	workers.Go(func() { appGateway.RunFlush(ctx) })
	if conf.SubAppEnvoyRehearsal {
		workers.Go(func() {
			// The private rehearsal listener must not affect the serving gateway.
			if err := appGateway.RunEnvoy(ctx); err != nil {
				slog.Error("gateway: Envoy rehearsal stopped", "error", err)
			}
		})
	}
	if sandboxProvider != nil {
		workers.Go(func() { sandboxProvider.StartGC(ctx) })
	}
	server := &http.Server{Addr: ":11990", Handler: router, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 90 * time.Second,
		ErrorLog: slog.NewLogLogger(slog.Default().Handler(), slog.LevelError)}
	// Stop network workers before closing their database and Redis pools.
	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
		if sandboxProvider != nil {
			_ = sandboxProvider.Close(shutdown)
		}
	}()
	err = server.ListenAndServe()
	stop()
	workers.Wait()
	<-shutdownDone
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

// originScheme returns http or https for app subdomains, following the workbench origin.
func originScheme(origin string) string {
	if strings.HasPrefix(origin, "http://") {
		return "http"
	}
	return "https"
}
