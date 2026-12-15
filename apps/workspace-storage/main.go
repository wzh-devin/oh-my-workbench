package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"
)

func main() {
	// 与主应用 apps/api 保持一致：本地开发从仓库根目录 .env.local 加载配置，已有进程环境变量优先。
	if err := godotenv.Load("../../.env.local"); err != nil && !errors.Is(err, os.ErrNotExist) {
		slog.Error("failed to load ../../.env.local", "error", err)
		os.Exit(1)
	}

	listenAddr := firstEnv("WORKSPACE_STORAGE_LISTEN_ADDR", "LISTEN_ADDR", ":19080")
	homeDir, err := filepath.Abs(firstEnv("OMW_HOME", "", "/data/omw"))
	if err != nil {
		slog.Error("invalid OMW_HOME", "error", err)
		os.Exit(1)
	}
	rootDir := filepath.Join(homeDir, homeWorkspacesDir)
	// The workspace root is derived from OMW_HOME. A legacy setting pointing elsewhere means an unmigrated layout.
	if legacy := firstEnv("WORKSPACES_ROOT", "", ""); legacy != "" {
		if abs, absErr := filepath.Abs(legacy); absErr != nil || abs != rootDir {
			slog.Error("WORKSPACES_ROOT conflicts with OMW_HOME; migrate the workspaces into OMW_HOME/workspaces and remove it", "legacy", legacy, "home", homeDir)
			os.Exit(1)
		}
	}
	token := firstEnv("STORAGE_TOKEN", "WORKSPACE_STORAGE_TOKEN", "")
	homeToken := firstEnv("AGENT_HOME_TOKEN", "", "")
	if token == "" || homeToken == "" || homeToken == token {
		slog.Error("STORAGE_TOKEN and a distinct AGENT_HOME_TOKEN are required")
		os.Exit(1)
	}
	home, err := prepareHome(homeDir)
	if err != nil {
		slog.Error("failed to prepare agent home", "home", homeDir, "error", err)
		os.Exit(1)
	}
	defer home.Close()

	srv := &storageServer{
		rootDir: rootDir,
		homeDir: homeDir,
		token:   token,
	}

	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.CustomRecovery(func(ctx *gin.Context, recovered any) {
		slog.Error("workspace storage panic", "error", recovered)
		respondStorageFailure(ctx, http.StatusInternalServerError, "存储操作异常，请核对文件状态")
	}))
	r.HandleMethodNotAllowed = true
	r.NoRoute(func(ctx *gin.Context) {
		respondStorageFailure(ctx, http.StatusNotFound, "接口不存在")
	})
	r.NoMethod(func(ctx *gin.Context) {
		respondStorageFailure(ctx, http.StatusMethodNotAllowed, "请求方法不支持")
	})

	r.GET("/healthz", srv.requireAuth(), srv.handleHealthz)
	(&homeServer{storageServer: srv, home: home, token: homeToken}).registerHomeRoutes(r)
	ws := r.Group("/workspaces/:rootKey", srv.requireAuth(), srv.resolveWorkspace())
	{
		ws.POST("/init", srv.handleInitWorkspace)
		ws.DELETE("", srv.handleDeleteWorkspace)
		ws.POST("/read", srv.handleRead)
		ws.GET("/image", srv.handleReadImage)
		ws.POST("/search", srv.handleSearch)
		ws.POST("/patch", srv.handlePatch)
		ws.GET("/tree", srv.handleListTree)
		ws.GET("/tree/page", srv.handleListFilesPage)
		ws.GET("/file/page", srv.handleReadFilePage)
		ws.PATCH("/file", srv.handleEditFile)
		ws.GET("/file", srv.handleReadFile)
		ws.GET("/file/raw", srv.handleReadFileRaw)
		ws.PUT("/file", srv.handleWriteFile)
		ws.PUT("/file/raw", srv.handleWriteFileRaw)
		ws.DELETE("/delete", srv.handleDelete)
	}

	httpServer := &http.Server{
		Addr:              listenAddr,
		Handler:           r,
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		slog.Info("workspace-storage listening", "addr", listenAddr, "home", homeDir)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("workspace-storage server failed", "error", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	slog.Info("workspace-storage shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
}

// firstEnv 按优先级依次读取环境变量，均为空时返回 fallback。
func firstEnv(primary, secondary, fallback string) string {
	if v := os.Getenv(primary); v != "" {
		return v
	}
	if secondary != "" {
		if v := os.Getenv(secondary); v != "" {
			return v
		}
	}
	return fallback
}
