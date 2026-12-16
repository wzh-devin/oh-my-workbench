package config

import (
	"cmp"
	"crypto/x509"
	"errors"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/joho/godotenv"
)

type Config struct {
	PlatformOnly           bool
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
	// SubAppRoot holds sub-app releases; SUB_APP_ROOT, default data/sub-apps.
	SubAppRoot string
	// SubAppDomain is the parent of app subdomains with an optional port, e.g. apps.example.net; empty turns the gateway off.
	SubAppDomain string
	// WorkbenchOrigin is the main site's origin, where app visitors sign in, e.g. https://workbench.example.net.
	WorkbenchOrigin string
	// SubAppHostRoot is SubAppRoot as the Docker daemon sees it; server app containers bind its subdirectories.
	SubAppHostRoot string
	// SubAppNetwork is the Docker network server app containers join.
	SubAppNetwork string
	// SubAppImage is the pre-pulled Deno image server apps run in.
	SubAppImage               string
	SubAppImageRepositories   []string
	SubAppEnvoyRehearsal      bool
	SubAppCredentialRehearsal bool
	// AgentRunConcurrency 为本进程同时执行的聊天 Run 上限，超出部分排队。
	AgentRunConcurrency int
}

var load = sync.OnceValue(read)

// read loads process configuration once and validates deployment settings.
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
		SubAppRoot:             os.Getenv("SUB_APP_ROOT"),
		SubAppDomain:           strings.ToLower(strings.TrimSpace(os.Getenv("SUB_APP_DOMAIN"))),
		WorkbenchOrigin:        strings.TrimSuffix(strings.TrimSpace(os.Getenv("WORKBENCH_ORIGIN")), "/"),
	}
	conf.SubAppImageRepositories = ImageRepositories()
	switch os.Getenv("OMW_PLATFORM_ONLY") {
	case "true":
		conf.PlatformOnly = true
	case "", "false":
	default:
		panic("OMW_PLATFORM_ONLY 必须为 true 或 false")
	}
	switch os.Getenv("SUB_APP_CREDENTIAL_REHEARSAL") {
	case "true":
		conf.SubAppCredentialRehearsal = true
	case "false", "":
	default:
		panic("SUB_APP_CREDENTIAL_REHEARSAL 必须为 true 或 false")
	}
	switch os.Getenv("SUB_APP_ENVOY_REHEARSAL") {
	case "true":
		if conf.SubAppDomain == "" {
			panic("Envoy 演练需要配置 SUB_APP_DOMAIN")
		}
		conf.SubAppEnvoyRehearsal = true
	case "", "false":
	default:
		panic("SUB_APP_ENVOY_REHEARSAL 必须为 true 或 false")
	}
	if conf.SubAppRoot == "" {
		conf.SubAppRoot = "data/sub-apps"
	}
	// Bind mounts need absolute paths; an API on the Docker host itself sees the same paths as the daemon.
	if root, err := filepath.Abs(conf.SubAppRoot); err == nil {
		conf.SubAppRoot = root
	}
	conf.SubAppHostRoot = cmp.Or(os.Getenv("SUB_APP_HOST_ROOT"), conf.SubAppRoot)
	conf.SubAppImage = cmp.Or(os.Getenv("SUB_APP_IMAGE"), "denoland/deno:distroless-2.9.9")
	// A host-run API reaches containers through published loopback ports, so the default bridge network will do.
	conf.SubAppNetwork = os.Getenv("SUB_APP_NETWORK")
	if conf.SubAppNetwork == "" {
		conf.SubAppNetwork = "omw-apps"
		if conf.SandboxPublishLoopback {
			conf.SubAppNetwork = "bridge"
		}
	}
	// App visitors without a session are sent to the workbench to sign in, so the gateway needs its origin.
	if conf.SubAppDomain != "" {
		origin, err := url.Parse(conf.WorkbenchOrigin)
		if err != nil || (origin.Scheme != "http" && origin.Scheme != "https") || origin.Host == "" || origin.Path != "" {
			panic("配置 SUB_APP_DOMAIN 时必须同时配置 WORKBENCH_ORIGIN，例如 https://workbench.example.net")
		}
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

// ImageRepositories reads the exact allowlist without requiring API or database credentials on the image worker.
func ImageRepositories() []string {
	var repos []string
	for _, repo := range strings.Split(os.Getenv("SUB_APP_IMAGE_REPOSITORIES"), ",") {
		if repo = strings.TrimSpace(repo); repo != "" {
			repos = append(repos, repo)
		}
	}
	return repos
}
