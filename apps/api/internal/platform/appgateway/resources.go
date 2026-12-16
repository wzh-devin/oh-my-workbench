package appgateway

import (
	"fmt"
	"net/netip"
	"strconv"
	"strings"
	"time"

	cluster "github.com/envoyproxy/go-control-plane/envoy/config/cluster/v3"
	core "github.com/envoyproxy/go-control-plane/envoy/config/core/v3"
	endpoint "github.com/envoyproxy/go-control-plane/envoy/config/endpoint/v3"
	listener "github.com/envoyproxy/go-control-plane/envoy/config/listener/v3"
	route "github.com/envoyproxy/go-control-plane/envoy/config/route/v3"
	ext_authz "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/http/ext_authz/v3"
	router "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/http/router/v3"
	manager "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/network/http_connection_manager/v3"
	http_types "github.com/envoyproxy/go-control-plane/envoy/type/v3"
	"github.com/envoyproxy/go-control-plane/pkg/cache/types"
	cache "github.com/envoyproxy/go-control-plane/pkg/cache/v3"
	resource "github.com/envoyproxy/go-control-plane/pkg/resource/v3"
	"google.golang.org/protobuf/types/known/anypb"
	"google.golang.org/protobuf/types/known/durationpb"
	"google.golang.org/protobuf/types/known/wrapperspb"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

const (
	controlCluster  = "omw-control"
	platformCluster = "omw-platform"
	routeName       = "omw-apps"
	authFilter      = "envoy.filters.http.ext_authz"
)

// Deployment describes an internal upstream chosen by the control plane, never an address from a manifest.
// A staged or draining deployment retains its cluster but does not publish a virtual host.
type Deployment struct {
	AppID        int64
	DeploymentID int64
	Host         string
	Endpoint     netip.AddrPort
	Web          bool
	Serving      bool
	HealthPath   string
}

// socket creates a literal address without delegating name resolution to the proxy.
func socket(addr netip.AddrPort) *core.Address {
	return &core.Address{Address: &core.Address_SocketAddress{SocketAddress: &core.SocketAddress{
		Address: addr.Addr().String(), PortSpecifier: &core.SocketAddress_PortValue{PortValue: uint32(addr.Port())},
	}}}
}

// ingress installs authorization before the terminal router. Errors fail closed, including control-plane outages.
func ingress(bind netip.AddrPort, ads *core.ConfigSource) (*listener.Listener, error) {
	authConfig, err := anypb.New(&ext_authz.ExtAuthz{
		TransportApiVersion: core.ApiVersion_V3, StatusOnError: &http_types.HttpStatus{Code: http_types.StatusCode_ServiceUnavailable},
		Services: &ext_authz.ExtAuthz_GrpcService{GrpcService: &core.GrpcService{
			TargetSpecifier: &core.GrpcService_EnvoyGrpc_{EnvoyGrpc: &core.GrpcService_EnvoyGrpc{ClusterName: controlCluster}},
			Timeout:         durationpb.New(2 * time.Second),
		}},
	})
	if err != nil {
		return nil, err
	}
	routerConfig, err := anypb.New(&router.Router{})
	if err != nil {
		return nil, err
	}
	hcm, err := anypb.New(&manager.HttpConnectionManager{
		StatPrefix: routeName, NormalizePath: wrapperspb.Bool(true), PathWithEscapedSlashesAction: manager.HttpConnectionManager_REJECT_REQUEST,
		RouteSpecifier: &manager.HttpConnectionManager_Rds{Rds: &manager.Rds{RouteConfigName: routeName, ConfigSource: ads}},
		HttpFilters: []*manager.HttpFilter{
			{Name: authFilter, ConfigType: &manager.HttpFilter_TypedConfig{TypedConfig: authConfig}},
			{Name: "envoy.filters.http.router", ConfigType: &manager.HttpFilter_TypedConfig{TypedConfig: routerConfig}},
		},
	})
	if err != nil {
		return nil, err
	}
	filter := &listener.Filter{Name: "envoy.filters.network.http_connection_manager", ConfigType: &listener.Filter_TypedConfig{TypedConfig: hcm}}
	return &listener.Listener{Name: routeName, Address: socket(bind), FilterChains: []*listener.FilterChain{{Filters: []*listener.Filter{filter}}}}, nil
}

// virtualHost keeps the callback and web root on Go, with segment-aware routing for API paths.
func virtualHost(d Deployment, name string) (*route.VirtualHost, error) {
	disabled, err := anypb.New(&ext_authz.ExtAuthzPerRoute{Override: &ext_authz.ExtAuthzPerRoute_Disabled{Disabled: true}})
	if err != nil {
		return nil, err
	}
	checked, err := anypb.New(&ext_authz.ExtAuthzPerRoute{Override: &ext_authz.ExtAuthzPerRoute_CheckSettings{CheckSettings: &ext_authz.CheckSettings{
		ContextExtensions: map[string]string{appContext: strconv.FormatInt(d.AppID, 10), deploymentContext: strconv.FormatInt(d.DeploymentID, 10)},
	}}})
	if err != nil {
		return nil, err
	}
	host := &route.VirtualHost{Name: name, Domains: []string{d.Host}}
	// Direct responses have no upstream. Only the trusted Go cluster handles a bypassed route.
	add := func(prefix, target string) {
		match := &route.RouteMatch{PathSpecifier: &route.RouteMatch_PathSeparatedPrefix{PathSeparatedPrefix: prefix}}
		if prefix == "/" {
			match.PathSpecifier = &route.RouteMatch_Prefix{Prefix: "/"}
		}
		rule := &route.Route{Match: match, TypedPerFilterConfig: map[string]*anypb.Any{authFilter: disabled}}
		if target == "" {
			rule.Action = &route.Route_DirectResponse{DirectResponse: &route.DirectResponseAction{Status: 404}}
		} else {
			rule.Action = &route.Route_Route{Route: &route.RouteAction{ClusterSpecifier: &route.RouteAction_Cluster{Cluster: target}, Timeout: durationpb.New(0)}}
			if target == platformCluster && d.Web && prefix == "/" {
				rule.RequestHeadersToAdd = []*core.HeaderValueOption{{Header: &core.HeaderValue{Key: strings.ToLower(subapp_domain.WebDeploymentHeader), Value: strconv.FormatInt(d.DeploymentID, 10)}, AppendAction: core.HeaderValueOption_OVERWRITE_IF_EXISTS_OR_ADD}}
			}
			if target != platformCluster {
				rule.TypedPerFilterConfig[authFilter] = checked
				// Rehearsal has no application cookie policy yet. Only the trusted login route may set cookies.
				rule.ResponseHeadersToRemove = []string{"set-cookie"}
			}
		}
		host.Routes = append(host.Routes, rule)
	}
	add(subapp_domain.ActionPrefix, "")
	add(subapp_domain.PlatformPrefix, platformCluster)
	if d.Endpoint.IsValid() {
		if d.HealthPath != "" && d.HealthPath != "/" {
			add(d.HealthPath, "")
		}
		if d.Web {
			add(subapp_domain.APIPrefix, name)
		} else {
			add("/", name)
		}
	}
	if d.Web {
		add("/", platformCluster)
	}
	return host, nil
}

// snapshot builds one complete ADS resource graph and rejects ambiguous or missing destinations.
func snapshot(version string, bind netip.AddrPort, deployments []Deployment) (*cache.Snapshot, error) {
	ads := &core.ConfigSource{ResourceApiVersion: core.ApiVersion_V3, ConfigSourceSpecifier: &core.ConfigSource_Ads{Ads: &core.AggregatedConfigSource{}}}
	listener, err := ingress(bind, ads)
	if err != nil {
		return nil, err
	}
	routes := &route.RouteConfiguration{Name: routeName, RequestHeadersToRemove: []string{"x-envoy-retry-on", "x-envoy-retry-grpc-on", "x-envoy-max-retries", "x-envoy-hedge-on-per-try-timeout"}}
	resources := map[resource.Type][]types.Resource{
		resource.ClusterType: {}, resource.EndpointType: {}, resource.RouteType: {routes}, resource.ListenerType: {listener},
	}
	hosts, ids := map[string]bool{}, map[int64]bool{}
	for _, d := range deployments {
		if d.AppID <= 0 || d.DeploymentID <= 0 || ids[d.DeploymentID] || (!d.Web && !d.Endpoint.IsValid()) || (d.Endpoint.IsValid() && d.Endpoint.Port() == 0) {
			return nil, fmt.Errorf("invalid or duplicate deployment %d", d.DeploymentID)
		}
		ids[d.DeploymentID] = true
		name := fmt.Sprintf("app-%d-%d", d.AppID, d.DeploymentID)
		if d.Endpoint.IsValid() {
			clusterConfig := &cluster.Cluster{Name: name, ConnectTimeout: durationpb.New(2 * time.Second),
				ClusterDiscoveryType: &cluster.Cluster_Type{Type: cluster.Cluster_EDS}, EdsClusterConfig: &cluster.Cluster_EdsClusterConfig{EdsConfig: ads}}
			upstream := &endpoint.LbEndpoint{HostIdentifier: &endpoint.LbEndpoint_Endpoint{Endpoint: &endpoint.Endpoint{Address: socket(d.Endpoint)}}}
			endpoints := &endpoint.ClusterLoadAssignment{ClusterName: name, Endpoints: []*endpoint.LocalityLbEndpoints{{LbEndpoints: []*endpoint.LbEndpoint{upstream}}}}
			resources[resource.ClusterType] = append(resources[resource.ClusterType], clusterConfig)
			resources[resource.EndpointType] = append(resources[resource.EndpointType], endpoints)
		}
		if !d.Serving {
			continue
		}
		host := strings.ToLower(d.Host)
		if host == "" || strings.ContainsAny(host, "* /\\") || hosts[host] {
			return nil, fmt.Errorf("invalid or duplicate application host %q", host)
		}
		hosts[host] = true
		vhost, err := virtualHost(d, name)
		if err != nil {
			return nil, err
		}
		routes.VirtualHosts = append(routes.VirtualHosts, vhost)
	}
	graph, err := cache.NewSnapshot(version, resources)
	if err != nil {
		return nil, err
	}
	return graph, graph.Consistent()
}
