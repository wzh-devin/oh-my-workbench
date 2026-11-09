package agentruntime

import (
	runtimepb "github.com/devin/oh-my-workbench/api/internal/platform/agentruntime/pb"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

type Client struct {
	runtimepb.AgentRuntimeClient
	conn *grpc.ClientConn
}

// NewClient 创建客户端
func NewClient(address string) (*Client, error) {
	conn, err := grpc.NewClient(
		address,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		return nil, err
	}
	return &Client{
		AgentRuntimeClient: runtimepb.NewAgentRuntimeClient(conn),
		conn: conn,
	}, nil
}

// Close 关闭客户端连接
func (client *Client) Close() error {
	return client.conn.Close()
}