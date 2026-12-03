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

	listenAddr := firstEnv("SANDBOX_DAEMON_LISTEN_ADDR", "LISTEN_ADDR", ":19090")
	workspaceDir := envOrDefault("WORKSPACE_DIR", "/workspace")
	token := os.Getenv("SANDBOX_TOKEN")
	if token == "" {
		slog.Error("SANDBOX_TOKEN is required")
		os.Exit(1)
	}

	srv := &daemonServer{
		workspaceDir: workspaceDir,
		token:        token,
	}

	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery(), srv.requireAuth())

	r.GET("/healthz", srv.handleHealthz)
	r.POST("/exec", srv.handleExec)

	httpServer := &http.Server{
		Addr:              listenAddr,
		Handler:           r,
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		slog.Info("sandbox-daemon listening", "addr", listenAddr, "workspace", workspaceDir)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("sandbox-daemon server failed", "error", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	slog.Info("sandbox-daemon shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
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