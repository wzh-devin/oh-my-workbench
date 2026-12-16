package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appruntime/trialnet"
)

type trialOptions struct {
	network  string
	link     string
	postgres string
}

type trialNetwork struct {
	ID         string
	Name       string
	Labels     map[string]string
	Internal   bool
	Driver     string
	Options    map[string]string
	Containers map[string]struct{ IPv4Address string }
	IPAM       struct{ Config []struct{ Subnet string } }
}

const (
	isolatedMode = "com.docker.network.bridge.gateway_mode_ipv4"
	trialLabel   = "omw.sub_app_trial"
)

// inspectNetwork requires an internal bridge. A network name from a release is never accepted.
func inspectNetwork(ctx context.Context, id string) (trialNetwork, error) {
	var network trialNetwork
	data, err := exec.CommandContext(ctx, "docker", "network", "inspect", "--format", "{{json .}}", "--", id).Output()
	if err != nil {
		return network, fmt.Errorf("检查演练网络失败: %w", err)
	}
	if err := json.Unmarshal(data, &network); err != nil {
		return network, err
	}
	if !network.Internal || network.Driver != "bridge" || network.ID == "" {
		return network, errors.New("演练入口必须使用专用 internal bridge")
	}
	return network, nil
}

// run uses the operator's Docker context for a bounded, private smoke test. No socket, registry credential,
// control endpoint, host path or published port is available to either the candidate or its link.
func (t trialOptions) run(ctx context.Context, ref string, m subapp_domain.Manifest) (err error) {
	if t.network == "" || !regexp.MustCompile(`^sha256:[0-9a-f]{64}$`).MatchString(t.link) {
		return errors.New("需要独立演练网络和固定的 subapp-link 镜像 ID")
	}
	front, err := inspectNetwork(ctx, t.network)
	if err != nil {
		return err
	}
	api := m.Components.API
	memory, cpu := m.Resources.MemoryMiB, m.Resources.CPUMilli
	if memory == 0 {
		memory = subapp_domain.DefaultMemoryMiB
	}
	if cpu == 0 {
		cpu = subapp_domain.DefaultCPUMilli
	}
	port := strconv.Itoa(api.Port)
	prefix := "omw-trial-" + strings.ToLower(rand.Text())
	upstream := prefix + "-app"
	link := prefix + "-link"
	appEnv := []string{"-e", "PORT=" + port}
	linkEnv := []string{"-e", trialnet.UpstreamEnv + "=" + upstream + ":" + port, "-e", trialnet.HealthEnv + "=" + api.HealthCheckPath}
	private := "name=" + prefix
	dbURL := os.Getenv("SUB_APP_TRIAL_DATABASE_URL")
	if dbURL != "" || t.postgres != "" {
		if m.Storage == nil || !slices.Contains(m.Storage.Kinds, subapp_domain.StoragePostgres) {
			return errors.New("版本未声明 PostgreSQL 存储")
		}
		db, ok := front.Containers[t.postgres]
		if !ok {
			return errors.New("获准的 PostgreSQL 容器不在演练网络")
		}
		addr, err := netip.ParsePrefix(db.IPv4Address)
		if err != nil || !addr.Addr().Is4() {
			return errors.New("获准的 PostgreSQL 容器缺少 IPv4 地址")
		}
		// Keep the database hostname for TLS. The application resolves it only to its own private link.
		dsn, err := url.Parse(dbURL)
		if err != nil || (dsn.Scheme != "postgres" && dsn.Scheme != "postgresql") || dsn.Hostname() != "db.trial.invalid" || (dsn.Port() != "" && dsn.Port() != strconv.Itoa(trialnet.PostgresPort)) {
			return errors.New("需要为 db.trial.invalid:5432 配置独立测试库连接")
		}
		private += ",alias=" + dsn.Hostname()
		linkEnv = append(linkEnv, "-e", trialnet.PostgresEnv+"="+netip.AddrPortFrom(addr.Addr(), trialnet.PostgresPort).String())
		appEnv = append(appEnv, "-e", "DATABASE_URL")
	} else if m.Storage != nil && !slices.Contains(m.Storage.Kinds, subapp_domain.StorageNone) {
		return errors.New("演练只支持无存储或单独批准的 PostgreSQL 测试库")
	}
	if len(m.Egress) > 0 {
		return errors.New("隔离演练尚未支持通用出口")
	}
	// The isolated gateway mode removes the host's address from this bridge. Older engines must fail closed.
	// Do not kill Docker mid-create on Ctrl-C. Wait for its resource ID so cleanup can target exactly this trial.
	allocating, finish := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	defer finish()
	cmd := exec.CommandContext(allocating, "docker", "network", "create", "--internal", "--driver", "bridge", "--opt", isolatedMode+"=isolated", "--label", trialLabel+"="+prefix, prefix)
	cmd.Stderr = os.Stderr
	raw, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("创建隔离网络失败: %w", err)
	}
	resources := trialResources{network: strings.TrimSpace(string(raw))}
	defer func() { err = errors.Join(err, resources.cleanup()) }()
	fmt.Fprintf(os.Stderr, "allocated trial network=%s\n", resources.network)
	isolated, err := inspectNetwork(ctx, resources.network)
	if err != nil {
		return err
	}
	if isolated.Options[isolatedMode] != "isolated" || len(isolated.IPAM.Config) != 1 || len(isolated.Containers) > 0 {
		return errors.New("无法确认无宿主网关的独占子网")
	}
	linkEnv = append(linkEnv, "-e", trialnet.SubnetEnv+"="+isolated.IPAM.Config[0].Subnet)
	// Keep image entrypoint and command intact. Docker runs the isolated helper first so the only allowed database
	// path can be ready before application initialization. The link never sees DATABASE_URL.
	linkID, err := resources.start(ctx, link, t.link, "", append(linkEnv,
		"--network", private, "--network", "name="+front.ID,
		"--memory", "64m", "--memory-swap", "64m", "--cpus", "0.25",
	)...)
	if err != nil {
		return err
	}
	appID, err := resources.start(ctx, upstream, ref, dbURL, append(appEnv,
		"--network", resources.network, "--memory", strconv.Itoa(memory)+"m", "--memory-swap", strconv.Itoa(memory)+"m",
		"--cpus", strconv.FormatFloat(float64(cpu)/1000, 'f', 3, 64),
	)...)
	if err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "trial network=%s app=%s link=%s\n", resources.network, appID, linkID)
	probe, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var last string
	for {
		out, e := exec.CommandContext(probe, "docker", "exec", linkID, "/subapp-link", "-probe").CombinedOutput()
		if e == nil {
			return nil
		}
		if len(out) > 0 {
			last = strings.TrimSpace(string(out))
		}
		select {
		case <-probe.Done():
			return fmt.Errorf("候选未通过入口探测: %w (%s)", probe.Err(), last)
		case <-time.After(500 * time.Millisecond):
		}
	}
}

// trialResources owns only daemon IDs returned by this invocation.
type trialResources struct {
	network    string
	containers []string
}

// start applies the node sandbox and records each ID before Docker start can fail.
func (r *trialResources) start(ctx context.Context, name, image, dbURL string, args ...string) (string, error) {
	opts := []string{
		"create", "--name", name, "--label", trialLabel + "=" + r.network, "--pull", "never", "--read-only", "--user", "65534:65534",
		"--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--pids-limit", "128",
		"--no-healthcheck", "--log-driver", "none", "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777",
		"--dns", "127.0.0.1",
	}
	// Docker CLI can inject proxy credentials from the operator's client configuration.
	for _, key := range []string{"HTTP_PROXY", "HTTPS_PROXY", "FTP_PROXY", "ALL_PROXY", "NO_PROXY"} {
		opts = append(opts, "-e", key+"=", "-e", strings.ToLower(key)+"=")
	}
	opts = append(opts, args...)
	if err := ctx.Err(); err != nil {
		return "", err
	}
	allocation, done := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	defer done()
	build := exec.CommandContext(allocation, "docker", append(opts, image)...)
	build.Stderr = os.Stderr
	if dbURL != "" {
		build.Env = append(os.Environ(), "DATABASE_URL="+dbURL)
	}
	out, e := build.Output()
	if e != nil {
		return "", fmt.Errorf("创建 %s 失败: %w", name, e)
	}
	id := strings.TrimSpace(string(out))
	r.containers = append(r.containers, id)
	start := exec.CommandContext(ctx, "docker", "start", id)
	start.Stderr = os.Stderr
	if e := start.Run(); e != nil {
		return "", fmt.Errorf("启动 %s 失败: %w", name, e)
	}
	return id, nil
}

// recoverTrial rebuilds the ownership list after a worker crash. The operator must stop the worker first.
func recoverTrial(ctx context.Context, id string) error {
	fullID := regexp.MustCompile(`^[a-f0-9]{64}$`)
	if !fullID.MatchString(id) {
		return errors.New("清理演练需要完整的隔离网络 ID")
	}
	network, err := inspectNetwork(ctx, id)
	if err != nil {
		return err
	}
	if network.ID != id || !strings.HasPrefix(network.Name, "omw-trial-") || network.Labels[trialLabel] != network.Name || network.Options[isolatedMode] != "isolated" {
		return errors.New("拒绝清理非演练网络")
	}
	// Network inspection omits stopped and not-yet-started containers. Their labels still bind them
	// to this exact network ID, including a crash between Docker create and start.
	list := exec.CommandContext(ctx, "docker", "container", "ls", "--all", "--no-trunc", "--filter", "label="+trialLabel+"="+id, "--format", "{{.ID}} {{.Names}}")
	list.Stderr = os.Stderr
	out, err := list.Output()
	if err != nil {
		return err
	}
	owned := make(map[string]string)
	for line := range strings.Lines(string(out)) {
		container, name, _ := strings.Cut(strings.TrimSpace(line), " ")
		if !fullID.MatchString(container) || (name != network.Name+"-app" && name != network.Name+"-link") || owned[name] != "" {
			return errors.New("演练容器归属不明确，已保留现场")
		}
		owned[name] = container
	}
	resources := trialResources{network: id}
	for _, name := range []string{network.Name + "-link", network.Name + "-app"} {
		if container := owned[name]; container != "" {
			resources.containers = append(resources.containers, container)
			delete(network.Containers, container)
		}
	}
	if len(network.Containers) > 0 {
		return errors.New("隔离网络存在其他容器，已保留现场")
	}
	return resources.cleanup()
}

// cleanup releases the application before its link and the network last, even if the trial was interrupted.
func (r *trialResources) cleanup() error {
	cleanup, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var err error
	for _, id := range slices.Backward(r.containers) {
		if e := exec.CommandContext(cleanup, "docker", "rm", "-f", "-v", id).Run(); e != nil {
			err = errors.Join(err, fmt.Errorf("清理容器 %s 失败: %w", id, e))
		}
	}
	if e := exec.CommandContext(cleanup, "docker", "network", "rm", r.network).Run(); e != nil {
		err = errors.Join(err, fmt.Errorf("清理网络 %s 失败: %w", r.network, e))
	}
	return err
}
