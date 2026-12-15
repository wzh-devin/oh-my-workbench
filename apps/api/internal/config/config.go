package config

import (
	"crypto/x509"
	"errors"
	"net/netip"
	"os"
	"strconv"
	"strings"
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
	// HomeHostRoot is OMW_HOME as seen by the Docker daemon; sandboxes bind subdirectories of it.
	HomeHostRoot string
	// AgentHomeToken authorizes the storage home API. Only the API holds it; runtimes and sandboxes never do.
	AgentHomeToken string
	// PluginAllowedNetworks lists private prefixes plugin traffic may reach, e.g. a LAN MCP server.
	PluginAllowedNetworks []netip.Prefix
	// PluginRootCAs is the system pool plus PLUGIN_CA_FILE, set only when that PEM bundle is configured.
	PluginRootCAs *x509.CertPool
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
		HomeHostRoot:           os.Getenv("OMW_HOME_HOST"),
		AgentHomeToken:         os.Getenv("AGENT_HOME_TOKEN"),
	}
	for _, item := range strings.FieldsFunc(os.Getenv("PLUGIN_ALLOWED_NETWORKS"), func(r rune) bool { return r == ',' || r == ' ' }) {
		prefix, err := netip.ParsePrefix(item)
		if err != nil {
			panic("PLUGIN_ALLOWED_NETWORKS 必须是逗号分隔的 CIDR 列表")
		}
		conf.PluginAllowedNetworks = append(conf.PluginAllowedNetworks, prefix.Masked())
	}
	if file := os.Getenv("PLUGIN_CA_FILE"); file != "" {
		pem, err := os.ReadFile(file)
		pool, poolErr := x509.SystemCertPool()
		if err != nil || poolErr != nil || !pool.AppendCertsFromPEM(pem) {
			panic("PLUGIN_CA_FILE 必须是可读取的 PEM 证书文件")
		}
		conf.PluginRootCAs = pool
	}
	if conf.DatabaseURL == "" || conf.RedisAddr == "" {
		panic("缺少 DATABASE_URL、REDIS_ADDR")
	}
	return conf
}

func Get() Config { return load() }
