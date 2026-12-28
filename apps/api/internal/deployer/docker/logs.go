package docker

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

const (
	containerExited = "exited"
	stdout          = "stdout"
	stderr          = "stderr"
	// Keep complete records and leave room for JSON escaping in the private protocol.
	maxLogBytes = 256 << 10
)

// Logs reads a non-following snapshot from an already resolved non-TTY application.
func (c *Client) Logs(ctx context.Context, container Container) (*subapp.LogTail, error) {
	if !FullID.MatchString(container.ID) || container.HostConfig.LogConfig == nil {
		return nil, errors.New("invalid log source")
	}
	tail := &subapp.LogTail{Disabled: container.HostConfig.LogConfig.Type == "none"}
	if container.State.Status == containerExited {
		tail.ExitCode = &container.State.ExitCode
		tail.OOMKilled = container.State.OOMKilled
	}
	if tail.Disabled {
		return tail, nil
	}
	tail.Lines = make([]subapp.LogLine, 0, 200)
	path := "/containers/" + container.ID + "/logs?stdout=1&stderr=1&timestamps=1&tail=200"
	err := c.request(ctx, http.MethodGet, path, nil, func(r io.Reader) error {
		// Docker splits long lines across frames. Reassemble each stream before masking
		// so a credential crossing a frame boundary cannot escape exact-value redaction.
		pending := map[string]*strings.Builder{stdout: {}, stderr: {}}
		stamps := map[string]time.Time{}
		total := 0
		// Apply the same bounds to newline records and a stopped container's final fragments.
		appendLine := func(stream string, at time.Time, message string) {
			if len(message) > maxLogBytes {
				message = "单条日志超过 256 KiB，内容已省略"
			}
			tail.Lines = append(tail.Lines, subapp.LogLine{Stream: stream, CreatedAt: at, Message: message})
			total += len(message)
			for total > maxLogBytes || len(tail.Lines) > 200 {
				total -= len(tail.Lines[0].Message)
				tail.Lines = tail.Lines[1:]
			}
		}
		for {
			stream, size, err := streamHeader(r)
			if err == io.EOF {
				if tail.ExitCode != nil {
					first, second := stdout, stderr
					if stamps[second].Before(stamps[first]) {
						first, second = second, first
					}
					for _, name := range []string{first, second} {
						if pending[name].Len() > 0 {
							appendLine(name, stamps[name], pending[name].String())
						}
					}
				}
				return nil
			}
			if err != nil {
				return err
			}
			if size > maxLogBytes {
				return errors.New("oversized log frame")
			}
			frame := make([]byte, size)
			if _, err := io.ReadFull(r, frame); err != nil {
				return err
			}
			stamp, message, ok := strings.Cut(string(frame), " ")
			at, err := time.Parse(time.RFC3339Nano, stamp)
			if !ok || err != nil {
				return errors.New("invalid log timestamp")
			}
			stamps[stream] = at
			buf := pending[stream]
			if buf.Len() <= maxLogBytes {
				buf.WriteString(message)
			}
			// A running service may still be writing the final line. Wait for its newline.
			if !strings.HasSuffix(message, "\n") {
				continue
			}
			message = strings.TrimSuffix(buf.String(), "\n")
			buf.Reset()
			appendLine(stream, at, message)
		}
	})
	if err != nil {
		return nil, err
	}
	return tail, nil
}
