// Package appgateway implements the private Envoy control and authorization protocols.
package appgateway

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	core "github.com/envoyproxy/go-control-plane/envoy/config/core/v3"
	auth "github.com/envoyproxy/go-control-plane/envoy/service/auth/v3"
	types "github.com/envoyproxy/go-control-plane/envoy/type/v3"
	"google.golang.org/genproto/googleapis/rpc/status"
	"google.golang.org/grpc/codes"
)

const (
	appContext        = "app_id"
	deploymentContext = "deployment_id"
)

// Authorizer validates one browser request against the installation and deployment selected by RDS.
type Authorizer interface {
	CheckUpstream(r *http.Request, appID, deploymentID int64) (http.Header, int, error)
}

type authorization struct {
	auth.UnimplementedAuthorizationServer
	gateway Authorizer
}

// Check trusts only route context supplied by the private Envoy listener. User headers cannot select a deployment.
func (a *authorization) Check(ctx context.Context, in *auth.CheckRequest) (*auth.CheckResponse, error) {
	attrs := in.GetAttributes()
	input := attrs.GetRequest().GetHttp()
	binding := attrs.GetContextExtensions()
	appID, appErr := strconv.ParseInt(binding[appContext], 10, 64)
	depID, depErr := strconv.ParseInt(binding[deploymentContext], 10, 64)
	target, err := url.ParseRequestURI(input.GetPath())
	if err != nil || target.IsAbs() || target.Host != "" || input.GetMethod() == "" || input.GetHost() == "" || appErr != nil || depErr != nil || appID <= 0 || depID <= 0 {
		return denied(http.StatusForbidden, nil), nil
	}
	r := (&http.Request{Method: input.Method, URL: target, Host: input.Host, Header: http.Header{}}).WithContext(ctx)
	for k, v := range input.Headers {
		if !strings.HasPrefix(k, ":") {
			r.Header.Set(k, v)
		}
	}
	headers, code, err := a.gateway.CheckUpstream(r, appID, depID)
	if err != nil {
		slog.ErrorContext(ctx, "gateway: authorization unavailable", "app", appID, "deployment", depID, "error", err)
		return denied(http.StatusServiceUnavailable, nil), nil
	}
	var options []*core.HeaderValueOption
	for k, values := range headers {
		for _, value := range values {
			options = append(options, &core.HeaderValueOption{Header: &core.HeaderValue{Key: strings.ToLower(k), Value: value}, AppendAction: core.HeaderValueOption_OVERWRITE_IF_EXISTS_OR_ADD})
		}
	}
	if code != http.StatusOK {
		return denied(code, options), nil
	}
	// Envoy overwrites trusted headers. Remove every other caller-supplied platform header and unforwardable cookie.
	ok := &auth.OkHttpResponse{Headers: options}
	for k := range input.Headers {
		lower := strings.ToLower(k)
		if (lower == "cookie" || strings.HasPrefix(lower, "x-omw-")) && headers.Get(k) == "" {
			ok.HeadersToRemove = append(ok.HeadersToRemove, lower)
		}
	}
	return &auth.CheckResponse{Status: &status.Status{}, HttpResponse: &auth.CheckResponse_OkResponse{OkResponse: ok}}, nil
}

// denied returns a non-OK authorization decision even for a redirect to the login page.
func denied(code int, headers []*core.HeaderValueOption) *auth.CheckResponse {
	headers = append(headers, &core.HeaderValueOption{Header: &core.HeaderValue{Key: "cache-control", Value: "no-store"}})
	return &auth.CheckResponse{Status: &status.Status{Code: int32(codes.PermissionDenied)}, HttpResponse: &auth.CheckResponse_DeniedResponse{DeniedResponse: &auth.DeniedHttpResponse{
		Status: &types.HttpStatus{Code: types.StatusCode(code)}, Headers: headers,
	}}}
}
