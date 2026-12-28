package subapp

import (
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"slices"
	"strings"
)

// AllowedDestination restricts deployment destinations to unicast IPv4 destinations outside the per-app bridge pool.
func AllowedDestination(ip netip.Addr) bool {
	if !ip.Is4() || !ip.IsGlobalUnicast() {
		return false
	}
	bytes := ip.As4()
	return bytes[0] != 0 && bytes[0] < 224 && !(bytes[0] == 10 && bytes[1] == 231)
}

// BusinessPort excludes Docker and the workbench's API, storage, control and routing listeners.
func BusinessPort(port uint16) bool {
	switch port {
	case 0, 2375, 2376, 11990, 11991, ActionPort, 19080, 19090, 19091, 19093, ProxyControlPort:
		return false
	}
	return true
}

// DeploymentTarget validates an explicit TCP grant before storing its non-secret address.
func DeploymentTarget(target string) bool {
	host, _, err := net.SplitHostPort(target)
	if err != nil || len(host) > 253 || host == ActionHost || host == DatabaseAlias || host == "localhost" || !ValidEgressHost(target) {
		return false
	}
	if ip, err := netip.ParseAddr(host); err == nil {
		return AllowedDestination(ip)
	}
	if strings.Trim(host, "0123456789.") == "" {
		return false
	}
	for _, part := range strings.Split(host, ".") {
		if part == "" || len(part) > 63 || part[0] == '-' || part[len(part)-1] == '-' {
			return false
		}
	}
	return true
}

// PostgresTarget extracts a single TCP endpoint without ever returning the credential-bearing URL in an error.
// Custom connection formats require an explicit manual grant.
func PostgresTarget(value string) (string, error) {
	scheme, _, _ := strings.Cut(strings.ToLower(value), ":")
	if scheme != "postgres" && scheme != "postgresql" {
		return "", nil
	}
	invalid := fmt.Errorf("%w：请填写单个 PostgreSQL 主机和端口，不能在查询参数中覆盖目标", ErrInvalid)
	u, err := url.Parse(value)
	if err != nil || u.Host == "" || u.Fragment != "" || strings.HasSuffix(u.Host, ":") {
		return "", invalid
	}
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return "", invalid
	}
	for key := range query {
		switch strings.ToLower(key) {
		case "host", "hostaddr", "port", "service", "servicefile":
			return "", invalid
		}
	}
	port := u.Port()
	if port == "" {
		port = "5432"
	}
	target := net.JoinHostPort(strings.ToLower(u.Hostname()), port)
	if !DeploymentTarget(target) {
		return "", invalid
	}
	return target, nil
}

// ValidateEgress keeps the database first for secret reuse and requires explicit, distinct extra targets.
func (m Manifest) ValidateEgress(database string, targets []string) error {
	if len(targets) > MaxEgressTargets {
		return fmt.Errorf("%w：网络目标不能超过 %d 个", ErrInvalid, MaxEgressTargets)
	}
	if m.DeploymentEgress && database != "" {
		endpoint, err := PostgresTarget(database)
		if err != nil {
			return err
		}
		if len(targets) == 0 || endpoint != "" && targets[0] != endpoint {
			return fmt.Errorf("%w：请确认数据库主机和端口", ErrConfigIncomplete)
		}
	}
	seen := make(map[string]bool, len(targets))
	for _, target := range targets {
		if seen[target] || (m.DeploymentEgress && !DeploymentTarget(target)) || (!m.DeploymentEgress && !slices.Contains(m.Egress, target)) {
			return fmt.Errorf("%w：网络目标无效、未声明或重复", ErrInvalid)
		}
		seen[target] = true
	}
	return nil
}
