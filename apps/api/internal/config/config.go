package config

import (
	"errors"
	"os"
	"strconv"
	"sync"

	"github.com/joho/godotenv"
)

type Config struct {
	CookieSecure           bool
	WorkerID               int64
	DatabaseURL            string
	RedisAddr              string
	RedisPassword          string
	WorkspaceStorageURL    string
	WorkspaceStorageToken  string
	SandboxProxyURL        string
	SandboxNetwork         string
	SandboxImage           string
	SandboxPublishLoopback bool
	WorkspacesHostRoot     string
	// AgentRunConcurrency 为本进程同时执行的聊天 Run 上限，超出部分排队。
	AgentRunConcurrency int
}

var load = sync.OnceValue(read)

func read() Config {
	// API commands run from apps/api; the workspace owns the only local env file.
	if err := godotenv.Load("../../.env.local"); err != nil && !errors.Is(err, os.ErrNotExist) {
		panic("读取项目根目录 .env.local 配置失败")
	}
	worker := os.Getenv("WORKER_ID")
	if worker == "" {
		worker = "1"
	}
	workerID, err := strconv.ParseInt(worker, 10, 64)
	if err != nil || workerID < 0 || workerID > 1023 {
		panic("WORKER_ID 必须配置为 0 到 1023 的整数")
	}
	sandboxNetwork := os.Getenv("SANDBOX_NETWORK")
	if sandboxNetwork == "" {
		sandboxNetwork = "sandbox-net"
	}
	sandboxImage := os.Getenv("SANDBOX_IMAGE")
	if sandboxImage == "" {
		sandboxImage = "omw-sandbox-daemon:latest"
	}
	runConcurrency := 4
	if raw := os.Getenv("AGENT_RUN_CONCURRENCY"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 1 || value > 64 {
			panic("AGENT_RUN_CONCURRENCY 必须配置为 1 到 64 的整数")
		}
		runConcurrency = value
	}
	conf := Config{
		AgentRunConcurrency:    runConcurrency,
		CookieSecure:           os.Getenv("COOKIE_SECURE") != "false",
		WorkerID:               workerID,
		DatabaseURL:            os.Getenv("DATABASE_URL"),
		RedisAddr:              os.Getenv("REDIS_ADDR"),
		RedisPassword:          os.Getenv("REDIS_PASSWORD"),
		WorkspaceStorageURL:    os.Getenv("WORKSPACE_STORAGE_URL"),
		WorkspaceStorageToken:  os.Getenv("WORKSPACE_STORAGE_TOKEN"),
		SandboxProxyURL:        os.Getenv("SANDBOX_PROXY_URL"),
		SandboxNetwork:         sandboxNetwork,
		SandboxImage:           sandboxImage,
		SandboxPublishLoopback: os.Getenv("SANDBOX_PUBLISH_LOOPBACK") == "true",
		WorkspacesHostRoot:     os.Getenv("WORKSPACES_HOST_ROOT"),
	}
	if conf.DatabaseURL == "" || conf.RedisAddr == "" {
		panic("缺少 DATABASE_URL、REDIS_ADDR")
	}
	return conf
}

func Get() Config { return load() }
