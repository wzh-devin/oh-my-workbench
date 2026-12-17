package appgateway

import (
	"errors"
	"fmt"
	"net/netip"
	"time"

	cluster "github.com/envoyproxy/go-control-plane/envoy/config/cluster/v3"
	core "github.com/envoyproxy/go-control-plane/envoy/config/core/v3"
	endpoint "github.com/envoyproxy/go-control-plane/envoy/config/endpoint/v3"
	listener "github.com/envoyproxy/go-control-plane/envoy/config/listener/v3"
	route "github.com/envoyproxy/go-control-plane/envoy/config/route/v3"
	router "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/http/router/v3"
	manager "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/network/http_connection_manager/v3"
	tcp_proxy "github.com/envoyproxy/go-control-plane/envoy/extensions/filters/network/tcp_proxy/v3"
	"github.com/envoyproxy/go-control-plane/pkg/cache/types"
	resource "github.com/envoyproxy/go-control-plane/pkg/resource/v3"
	"google.golang.org/protobuf/types/known/anypb"
	"google.golang.org/protobuf/types/known/durationpb"
	"google.golang.org/protobuf/types/known/wrapperspb"

	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

const SourceHeader = "x-omw-private-source"

// egress installs one fixed destination per approved port, pinned by the node and bound only to this installation's gateway address.
func egress(resources map[resource.Type][]types.Resource, d Deployment) error {
	access := d.Access
	if access == nil {
		return nil
	}
	ip := d.Endpoint.Addr()
	if !ip.Is4() || !ip.IsPrivate() || !access.Gateway.Is4() || !access.Gateway.IsPrivate() || access.Gateway == ip {
		return errors.New("invalid private egress")
	}
	// Reject other sources even if routing on the Docker host changes.
	source := []*core.CidrRange{{AddressPrefix: ip.String(), PrefixLen: wrapperspb.UInt32(32)}}
	add := func(name string, port uint16, filter *listener.Filter) {
		resources[resource.ListenerType] = append(resources[resource.ListenerType], &listener.Listener{Name: name,
			Address:      socket(netip.AddrPortFrom(access.Gateway, port)),
			FilterChains: []*listener.FilterChain{{FilterChainMatch: &listener.FilterChainMatch{DirectSourcePrefixRanges: source}, Filters: []*listener.Filter{filter}}},
		})
	}
	for _, target := range access.Targets {
		if !subapp.AllowedDestination(target.Addr()) || target.Port() == 0 {
			return errors.New("invalid TCP grant")
		}
		name := fmt.Sprintf("out-%s-%d", d.InstanceID, target.Port())
		upstream := &endpoint.LbEndpoint{HostIdentifier: &endpoint.LbEndpoint_Endpoint{Endpoint: &endpoint.Endpoint{Address: socket(target)}}}
		resources[resource.ClusterType] = append(resources[resource.ClusterType], &cluster.Cluster{
			Name: name, ConnectTimeout: durationpb.New(3 * time.Second),
			ClusterDiscoveryType: &cluster.Cluster_Type{Type: cluster.Cluster_STATIC},
			LoadAssignment:       &endpoint.ClusterLoadAssignment{ClusterName: name, Endpoints: []*endpoint.LocalityLbEndpoints{{LbEndpoints: []*endpoint.LbEndpoint{upstream}}}},
		})
		config, err := anypb.New(&tcp_proxy.TcpProxy{StatPrefix: name, ClusterSpecifier: &tcp_proxy.TcpProxy_Cluster{Cluster: name}})
		if err != nil {
			return err
		}
		add(name, target.Port(), &listener.Filter{Name: "envoy.filters.network.tcp_proxy", ConfigType: &listener.Filter_TypedConfig{TypedConfig: config}})
	}
	if !access.Actions {
		return nil
	}
	// The dedicated action listener pins the caller's private IP and never forwards a client-selected destination.
	name := "actions-" + d.InstanceID
	routerConfig, err := anypb.New(&router.Router{})
	if err != nil {
		return err
	}
	action := &route.Route{
		Match:               &route.RouteMatch{PathSpecifier: &route.RouteMatch_Path{Path: subapp.ActionPath}},
		Action:              &route.Route_Route{Route: &route.RouteAction{ClusterSpecifier: &route.RouteAction_Cluster{Cluster: "omw-actions"}, Timeout: durationpb.New(120 * time.Second)}},
		RequestHeadersToAdd: []*core.HeaderValueOption{{Header: &core.HeaderValue{Key: SourceHeader, Value: ip.String()}, AppendAction: core.HeaderValueOption_OVERWRITE_IF_EXISTS_OR_ADD}},
	}
	config, err := anypb.New(&manager.HttpConnectionManager{
		StatPrefix:     name,
		RouteSpecifier: &manager.HttpConnectionManager_RouteConfig{RouteConfig: &route.RouteConfiguration{Name: name, VirtualHosts: []*route.VirtualHost{{Name: name, Domains: []string{"*"}, Routes: []*route.Route{action}}}}},
		HttpFilters:    []*manager.HttpFilter{{Name: "envoy.filters.http.router", ConfigType: &manager.HttpFilter_TypedConfig{TypedConfig: routerConfig}}},
	})
	if err != nil {
		return err
	}
	add(name, subapp.ActionPort, &listener.Filter{Name: "envoy.filters.network.http_connection_manager", ConfigType: &listener.Filter_TypedConfig{TypedConfig: config}})
	return nil
}
