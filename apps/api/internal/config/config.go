package config

import (
	"crypto/x509"
	"errors"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"

	"github.com/joho/godotenv"
)

type OAuthClient struct {
	ClientID, ClientSecret string
}

type Config struct {
	Google, GitHub                                                             OAuthClient
	BuilderSocket                                                              string
	BuilderApps                                                                []string
	SubAppCatalogURL                                                           string
	SystemAppRoot                                                              string
	DeployerSocket                                                             string
	SubAppActionHost                                                           string
	CookieSecure                                                               bool
	WorkerID                                                                   int64
	DatabaseURL                                                                string
	RedisAddr                                                                  string
	RedisPassword                                                              string
	WorkspaceStorageURL                                                        string
	WorkspaceStorageToken                                                      string
	SandboxEnabled                                                             bool
	SubAppControlHost, SubAppTraefikHost, SubAppControlAddress, SubAppRouteDir string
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
	WorkbenchOrigin         string
	SubAppImageRepositories []string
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
	runConcurrency := 4
	if raw := os.Getenv("AGENT_RUN_CONCURRENCY"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 1 || value > 64 {
			panic("AGENT_RUN_CONCURRENCY 必须配置为 1 到 64 的整数")
		}
		runConcurrency = value
	}
	conf := Config{
		Google:                OAuthClient{ClientID: os.Getenv("GOOGLE_CLIENT_ID"), ClientSecret: os.Getenv("GOOGLE_CLIENT_SECRET")},
		GitHub:                OAuthClient{ClientID: os.Getenv("GITHUB_CLIENT_ID"), ClientSecret: os.Getenv("GITHUB_CLIENT_SECRET")},
		AgentRunConcurrency:   runConcurrency,
		CookieSecure:          os.Getenv("COOKIE_SECURE") != "false",
		WorkerID:              workerID,
		DatabaseURL:           os.Getenv("DATABASE_URL"),
		RedisAddr:             os.Getenv("REDIS_ADDR"),
		RedisPassword:         os.Getenv("REDIS_PASSWORD"),
		WorkspaceStorageURL:   os.Getenv("WORKSPACE_STORAGE_URL"),
		WorkspaceStorageToken: os.Getenv("WORKSPACE_STORAGE_TOKEN"),
		SandboxEnabled:        os.Getenv("SANDBOX_ENABLED") == "true",
		SubAppControlHost:     os.Getenv("SUB_APP_CONTROL_HOST"),
		SubAppTraefikHost:     os.Getenv("SUB_APP_TRAEFIK_HOST"),
		SubAppRouteDir:        os.Getenv("SUB_APP_ROUTE_DIR"),
		SubAppControlAddress:  os.Getenv("SUB_APP_CONTROL_ADDRESS"),
		AgentHomeToken:        os.Getenv("AGENT_HOME_TOKEN"),
		SubAppRoot:            os.Getenv("SUB_APP_ROOT"),
		SubAppDomain:          strings.ToLower(strings.TrimSpace(os.Getenv("SUB_APP_DOMAIN"))),
		WorkbenchOrigin:       strings.TrimSuffix(strings.TrimSpace(os.Getenv("WORKBENCH_ORIGIN")), "/"),
	}
	conf.BuilderSocket = os.Getenv("SUB_APP_BUILDER_SOCKET")
	if conf.BuilderSocket != "" {
		conf.BuilderApps = strings.FieldsFunc(os.Getenv("SUB_APP_BUILDER_APPS"), func(r rune) bool { return r == ',' || r == ' ' })
	}
	conf.SystemAppRoot = os.Getenv("SYSTEM_APP_ROOT")
	conf.SubAppCatalogURL = os.Getenv("SUB_APP_CATALOG_URL")
	conf.DeployerSocket = os.Getenv("DEPLOYER_SOCKET")
	conf.SubAppActionHost = os.Getenv("SUB_APP_ACTION_HOST")
	conf.SubAppImageRepositories = ImageRepositories()
	if conf.SubAppRoot == "" {
		conf.SubAppRoot = "data/sub-apps"
	}
	if conf.Google.ClientID != "" || conf.Google.ClientSecret != "" || conf.GitHub.ClientID != "" || conf.GitHub.ClientSecret != "" {
		origin, err := url.Parse(conf.WorkbenchOrigin)
		if err != nil || origin.Hostname() == "" || origin.Scheme+"://"+origin.Host != conf.WorkbenchOrigin ||
			(origin.Scheme != "https" && !(origin.Scheme == "http" && (origin.Hostname() == "localhost" || origin.Hostname() == "127.0.0.1" || origin.Hostname() == "::1"))) {
			panic("配置第三方登录时请将 WORKBENCH_ORIGIN 设为 HTTPS 站点或本机开发地址")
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

// ImageRepositories reads the exact allowlist used for release registration.
func ImageRepositories() []string {
	var repos []string
	for _, repo := range strings.Split(os.Getenv("SUB_APP_IMAGE_REPOSITORIES"), ",") {
		if repo = strings.TrimSpace(repo); repo != "" {
			repos = append(repos, repo)
		}
	}
	return repos
}
