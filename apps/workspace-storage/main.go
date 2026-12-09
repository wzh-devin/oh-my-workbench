package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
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
	rootDir := firstEnv("WORKSPACES_ROOT", "WORKSPACES_HOST_ROOT", "/data/workspaces")
	token := firstEnv("STORAGE_TOKEN", "WORKSPACE_STORAGE_TOKEN", "")

	if token == "" {
		slog.Error("STORAGE_TOKEN or WORKSPACE_STORAGE_TOKEN is required")
		os.Exit(1)
	}
	if err := os.MkdirAll(rootDir, 0o750); err != nil {
		slog.Error("failed to prepare workspaces root", "root", rootDir, "error", err)
		os.Exit(1)
	}

	srv := &storageServer{
		rootDir: rootDir,
		token:   token,
	}

	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.CustomRecovery(func(ctx *gin.Context, recovered any) {
		slog.Error("workspace storage panic", "error", recovered)
		respondStorageFailure(ctx, http.StatusInternalServerError, "存储操作异常，请核对文件状态")
	}), srv.requireAuth())
	r.HandleMethodNotAllowed = true
	r.NoRoute(func(ctx *gin.Context) {
		respondStorageFailure(ctx, http.StatusNotFound, "接口不存在")
	})
	r.NoMethod(func(ctx *gin.Context) {
		respondStorageFailure(ctx, http.StatusMethodNotAllowed, "请求方法不支持")
	})

	r.GET("/healthz", srv.handleHealthz)
	ws := r.Group("/workspaces/:rootKey", srv.resolveWorkspace())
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
		slog.Info("workspace-storage listening", "addr", listenAddr, "root", rootDir)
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
