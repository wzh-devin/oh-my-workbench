// Package buildsandbox runs isolated commands on a private source snapshot.
package buildsandbox

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
)

// Failure carries an actionable execution result without exposing node details.
type Failure struct{ Message string }

// Error describes the failed build step.
func (f *Failure) Error() string { return f.Message }

// Task describes one execution. Only the caller supplies the command and archive.
type Task struct {
	Socket, Command string
	Environment     protocol.Environment
	Source          io.Reader
	Log             func(kind, data string) error
	OutputDir       string
	Collect         func(io.Reader) error
}

// Run revokes the lease on every exit, including a disconnected log reader or failed output import.
func (task Task) Run(ctx context.Context) (result error) {
	client := protocol.NewClient[protocol.SandboxSpec](task.Socket, protocol.Build)
	var secret [32]byte
	rand.Read(secret[:])
	spec := protocol.SandboxSpec{Token: hex.EncodeToString(secret[:]), Environment: task.Environment}
	ref := protocol.Ref{BuildID: rand.Text(), Launch: rand.Text()}
	created, err := client.Do(ctx, protocol.Command[protocol.SandboxSpec]{Operation: protocol.Create, Ref: ref, Spec: &spec})
	if err != nil {
		return err
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		for _, op := range []protocol.Operation{protocol.Stop, protocol.Remove} {
			if _, err := client.Do(cleanup, protocol.Command[protocol.SandboxSpec]{Operation: op, Ref: created.Ref}); err != nil {
				result = errors.Join(result, err)
				return
			}
		}
	}()
	if _, err := client.Do(ctx, protocol.Command[protocol.SandboxSpec]{Operation: protocol.Start, Ref: created.Ref}); err != nil {
		return err
	}
	httpClient := http.Client{Transport: protocol.Transport(task.Socket), Timeout: 11 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer httpClient.CloseIdleConnections()
	// Scope all data transfer to the lease. The host never interprets commands from the project.
	post := func(route string, body io.Reader) (io.ReadCloser, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://deployer"+protocol.Execution+route, body)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+spec.Token)
		resp, err := httpClient.Do(req)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode != http.StatusOK {
			resp.Body.Close()
			if route == "/output" {
				return nil, &Failure{Message: "不能读取产物，请检查目录、文件类型和 64 MiB 大小限制"}
			}
			return nil, fmt.Errorf("构建沙箱 %s 失败 (%s)", route, resp.Status)
		}
		return resp.Body, nil
	}
	uploaded, err := post("/source", task.Source)
	if err != nil {
		return err
	}
	uploaded.Close()
	raw, err := json.Marshal(struct {
		Command string `json:"command"`
		Timeout int    `json:"timeoutSeconds"`
	}{task.Command, 600})
	if err != nil {
		return err
	}
	stream, err := post("/exec", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	defer stream.Close()
	decoder := json.NewDecoder(stream)
	for {
		var event struct {
			Type, Data                     string
			ExitCode                       *int
			TimedOut, Cancelled, Truncated bool
		}
		if err := decoder.Decode(&event); err != nil {
			return fmt.Errorf("读取构建检查日志失败: %w", err)
		}
		switch event.Type {
		case "stdout", "stderr":
			if err := task.Log(event.Type, event.Data); err != nil {
				return err
			}
		case "exit":
			if event.Truncated {
				if err := task.Log("stderr", "构建日志已截断\n"); err != nil {
					return err
				}
			}
			if event.ExitCode == nil || event.TimedOut || event.Cancelled {
				return &Failure{Message: "构建中断或超时"}
			}
			if *event.ExitCode != 0 {
				return &Failure{Message: fmt.Sprintf("构建失败，退出码 %d", *event.ExitCode)}
			}
			if task.Collect == nil {
				return nil
			}
			output, err := post("/output", bytes.NewBufferString(task.OutputDir))
			if err != nil {
				return err
			}
			defer output.Close()
			return task.Collect(output)
		default:
			return errors.New("构建检查返回未知事件")
		}
	}
}
