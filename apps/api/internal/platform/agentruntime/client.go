package agentruntime

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	runtime_v1 "github.com/devin/oh-my-workbench/api/internal/platform/agentruntime/gen"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

type Client struct {
	conn   *grpc.ClientConn
	rpc    runtime_v1.ModelRuntimeClient
	runRPC runtime_v1.RunRuntimeClient
}

// SocketPath 与 Node 的本机私有目录约定一致；不开放 TCP 监听。
func SocketPath() string {
	if value := os.Getenv("AGENT_RUNTIME_SOCKET"); value != "" {
		return value
	}
	return filepath.Join("/tmp", "oh-my-workbench-"+strconv.Itoa(os.Getuid()), "runtime.sock")
}

// maxMessageBytes bounds one gRPC message. The run request carries the history after the compaction checkpoint,
// which the chat service caps below this size.
const maxMessageBytes = 8 << 20

func NewClient(socket string) (*Client, error) {
	if !filepath.IsAbs(socket) {
		return nil, agent_domain.ErrInvalid
	}
	conn, err := grpc.NewClient("unix://"+socket,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithDefaultCallOptions(grpc.MaxCallRecvMsgSize(maxMessageBytes), grpc.MaxCallSendMsgSize(maxMessageBytes)),
	)
	if err != nil {
		return nil, err
	}
	return &Client{conn: conn, rpc: runtime_v1.NewModelRuntimeClient(conn), runRPC: runtime_v1.NewRunRuntimeClient(conn)}, nil
}

func (c *Client) Close() error { return c.conn.Close() }

func (c *Client) Health(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	out, err := c.rpc.Health(ctx, &runtime_v1.HealthRequest{})
	if err != nil {
		return rpcError(err)
	}
	if out.Status != "serving" {
		return agent_domain.ErrUnavailable
	}
	return nil
}

func provider(in agent_dto.ProviderSnapshot) *runtime_v1.ProviderSnapshot {
	return &runtime_v1.ProviderSnapshot{ProviderId: in.ProviderID, ConfigRevision: in.ConfigRevision,
		Protocol: in.Protocol, ConfigJson: in.Config, CredentialsJson: in.Credentials}
}

func testResult(out *runtime_v1.TestResponse, expected ...string) (agent_dto.TestResult, error) {
	if out == nil {
		return agent_dto.TestResult{}, agent_domain.ErrUnavailable
	}
	result := agent_dto.TestResult{AdapterRevision: out.AdapterRevision, Checks: make([]agent_dto.TestCheck, 0, len(out.Checks))}
	for _, check := range out.Checks {
		if check == nil {
			return agent_dto.TestResult{}, agent_domain.ErrUnavailable
		}
		result.Checks = append(result.Checks, agent_dto.TestCheck{Name: check.Name, Status: check.Status,
			TestedAt: check.TestedAt, ErrorCode: check.ErrorCode, Message: check.Message})
	}
	return result, result.Validate(expected...)
}

func (c *Client) ListModels(ctx context.Context, in agent_dto.ProviderSnapshot) ([]agent_dto.CatalogModel, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	out, err := c.rpc.ListModels(ctx, provider(in))
	if err != nil {
		return nil, rpcError(err)
	}
	if out == nil || len(out.Models) > 2000 {
		return nil, agent_domain.ErrUnavailable
	}
	result := make([]agent_dto.CatalogModel, 0, len(out.Models))
	seen := make(map[string]bool)
	for _, model := range out.Models {
		if model == nil || seen[model.ModelId] || agent_domain.ValidateModel(model.ModelId, model.Name, model.ConfigJson) != nil {
			return nil, agent_domain.ErrUnavailable
		}
		seen[model.ModelId] = true
		result = append(result, agent_dto.CatalogModel{ModelID: model.ModelId, Name: model.Name, Config: model.ConfigJson})
	}
	return result, nil
}

func (c *Client) TestProvider(ctx context.Context, in agent_dto.ProviderSnapshot) (agent_dto.TestResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	out, err := c.rpc.TestProvider(ctx, provider(in))
	if err != nil {
		return agent_dto.TestResult{}, rpcError(err)
	}
	return testResult(out, "connection")
}

func (c *Client) TestModel(ctx context.Context, in agent_dto.ModelSnapshot) (agent_dto.TestResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	out, err := c.rpc.TestModel(ctx, &runtime_v1.ModelSnapshot{Provider: provider(in.Provider),
		ModelConfigId: in.ModelConfigID, ModelId: in.ModelID, ConfigRevision: in.ConfigRevision,
		ConfigJson: in.Config, Checks: in.Checks})
	if err != nil {
		return agent_dto.TestResult{}, rpcError(err)
	}
	checks := []string{"generation"}
	for _, check := range in.Checks {
		if check != "generation" {
			checks = append(checks, check)
		}
	}
	return testResult(out, checks...)
}

func rpcError(err error) error {
	switch status.Code(err) {
	case codes.Unimplemented:
		return agent_domain.ErrNotImplemented
	case codes.InvalidArgument:
		return agent_domain.ErrInvalid
	case codes.Canceled:
		return context.Canceled
	case codes.DeadlineExceeded:
		return context.DeadlineExceeded
	default:
		return agent_domain.ErrUnavailable
	}
}
