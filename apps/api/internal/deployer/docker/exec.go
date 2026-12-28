package docker

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"time"
)

// Process owns one upgraded Engine connection. All signals target a group inside the same container.
type Process struct {
	*net.UnixConn
	reader        *bufio.Reader
	client        *Client
	container, id string
	tty           bool
	pid           int
}

// attach negotiates a dedicated duplex stream without putting a command duration on the regular HTTP client.
func (c *Client) attach(ctx context.Context, container string, args, env []string, tty, input bool) (*Process, error) {
	id, err := c.create(ctx, "/containers/"+container+"/exec", struct {
		Cmd, Env                                     []string
		AttachStdout, AttachStderr, AttachStdin, Tty bool
	}{args, env, true, true, input, tty})
	if err != nil {
		return nil, err
	}
	var dial net.Dialer
	conn, err := dial.DialContext(ctx, "unix", c.socket)
	if err != nil {
		return nil, err
	}
	ready := false
	defer func() {
		if !ready {
			conn.Close()
		}
	}()
	deadline := time.Now().Add(10 * time.Second)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	if err = conn.SetDeadline(deadline); err != nil {
		return nil, err
	}
	raw, err := json.Marshal(struct{ Tty bool }{tty})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest(http.MethodPost, "http://docker/v1.47/exec/"+id+"/start", bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "tcp")
	req.Header.Set("Content-Type", "application/json")
	if err = req.Write(conn); err != nil {
		return nil, err
	}
	reader := bufio.NewReader(conn)
	resp, err := http.ReadResponse(reader, req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusSwitchingProtocols {
		return nil, fmt.Errorf("engine exec: %s", resp.Status)
	}
	ready = true
	return &Process{UnixConn: conn.(*net.UnixConn), reader: reader, client: c, id: id, container: container, tty: tty}, nil
}

// StartProcess checks the physical working directory inside the container before handing off to the chosen shell.
func (c *Client) StartProcess(ctx context.Context, container, dir, command string, env []string, tty, input bool) (*Process, error) {
	// The bootstrap reports its namespace PID before executing user code. No host PID or path crosses this boundary.
	const bootstrap = `set -e
cd -P "$1"
case "$PWD" in /workspace|/workspace/*) ;; *) exit 126 ;; esac
printf '%s\n' "$$"
if [ ! -t 0 ]; then
  read -r ack
  [ "$ack" = start ] || exit 125
  if [ "$3" = false ]; then exec </dev/null; fi
fi
if [ "$SANDBOX_PACKAGES" = 1 ]; then
  if [ -w /home/sandbox ]; then export HOME=/home/sandbox; fi
  export SANDBOX_BASE_PATH="$PATH"
  export SANDBOX_BASE_PYTHON="$(command -v python3 || true)"
  # Keep apt and dpkg themselves on the image's original libraries during management.
  if [ -z "$SANDBOX_ACTION" ]; then
    for pkg in "$HOME"/.local/share/omw-apt/active/*; do
      [ -d "$pkg" ] || continue
      for bin in "$pkg"/bin "$pkg"/usr/bin "$pkg"/sbin "$pkg"/usr/sbin; do
        if [ -d "$bin" ]; then PATH="$bin:$PATH"; fi
      done
      for lib in "$pkg"/lib "$pkg"/usr/lib "$pkg"/lib/*-linux-* "$pkg"/usr/lib/*-linux-*; do
        if [ -d "$lib" ]; then export LD_LIBRARY_PATH="$lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"; fi
      done
    done
  fi
  for root in /opt/omw/shared "$HOME/.local/share/mise"; do
    for tool in "$root"/active/*; do
      [ -d "$tool" ] || continue
      if [ -d "$tool/bin" ]; then PATH="$tool/bin:$PATH"; else PATH="$tool:$PATH"; fi
      if [ -x "$tool/bin/javac" ]; then export JAVA_HOME="$tool"; fi
    done
  done
  if [ -d "$HOME/.local/bin" ]; then PATH="$HOME/.local/bin:$PATH"; fi
  if [ -x "$PWD/.venv/bin/python" ]; then
    export VIRTUAL_ENV="$PWD/.venv"
    PATH="$VIRTUAL_ENV/bin:$PATH"
  fi
  export PATH
  if [ -x /bin/bash ]; then exec /bin/bash -c "$2"; fi
elif [ -x /bin/bash ]; then exec /bin/bash -lc "$2"; fi
exec /bin/sh -c "$2"`
	p, err := c.attach(ctx, container, []string{"/bin/sh", "-c", bootstrap, "omw", dir, command, strconv.FormatBool(input)}, env, tty, true)
	if err != nil {
		return nil, err
	}
	var line []byte
	for len(line) < 20 {
		if !tty {
			kind, size, err := streamHeader(p.reader)
			if err != nil || kind != stdout || size > 20 {
				break
			}
			chunk := make([]byte, size)
			if _, err := io.ReadFull(p.reader, chunk); err != nil {
				break
			}
			line = append(line, chunk...)
		} else {
			b, err := p.reader.ReadByte()
			if err != nil {
				break
			}
			line = append(line, b)
		}
		if len(line) > 0 && line[len(line)-1] == '\n' {
			pid, err := strconv.Atoi(string(bytes.TrimSpace(line)))
			if err != nil || pid <= 1 {
				break
			}
			p.pid = pid
			// Output from user code can share the PID frame or arrive on stderr first.
			// In non-TTY mode wait for the bootstrap frame before releasing the shell.
			if !tty {
				if _, err := io.WriteString(p, "start\n"); err != nil {
					p.Close()
					return nil, err
				}
			}
			if err = p.SetDeadline(time.Time{}); err != nil {
				p.Close()
				return nil, err
			}
			return p, nil
		}
	}
	p.Close()
	return nil, errors.New("cannot start command in workspace directory")
}

// streamHeader decodes the Engine's multiplexed non-terminal output without allocating from an untrusted length.
func streamHeader(reader io.Reader) (string, int64, error) {
	var h [8]byte
	if _, err := io.ReadFull(reader, h[:]); err != nil {
		return "", 0, err
	}
	size := int64(binary.BigEndian.Uint32(h[4:]))
	switch h[0] {
	case 1:
		return stdout, size, nil
	case 2:
		return stderr, size, nil
	default:
		return "", 0, errors.New("invalid engine stream")
	}
}

// Output drains both streams in wire order. A terminal has a single combined stream.
func (p *Process) Output(consume func(string, []byte)) error {
	buf := make([]byte, 16<<10)
	for {
		if p.tty {
			n, err := p.reader.Read(buf)
			if n > 0 {
				consume(stdout, buf[:n])
			}
			if err == io.EOF {
				return nil
			}
			if err != nil {
				return err
			}
			continue
		}
		kind, size, err := streamHeader(p.reader)
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		for size > 0 {
			n, err := io.ReadFull(p.reader, buf[:min(int64(len(buf)), size)])
			if n > 0 {
				consume(kind, buf[:n])
				size -= int64(n)
			}
			if err != nil {
				return err
			}
		}
	}
}

// ExitCode waits for the Engine to commit the result after its output stream closes.
func (p *Process) ExitCode(ctx context.Context) (int, error) {
	for {
		var status struct {
			Running     bool
			ExitCode    *int
			ContainerID string
		}
		if err := p.client.request(ctx, http.MethodGet, "/exec/"+p.id+"/json", nil, &status); err != nil {
			return -1, err
		}
		if status.ContainerID != p.container {
			return -1, errors.New("exec identity mismatch")
		}
		if !status.Running && status.ExitCode != nil {
			return *status.ExitCode, nil
		}
		select {
		case <-ctx.Done():
			return -1, ctx.Err()
		case <-time.After(20 * time.Millisecond):
		}
	}
}

// Signal controls the job group inside its container, never the host or the container's init process.
func (p *Process) Signal(ctx context.Context, signal string) error {
	if signal != "STOP" && signal != "CONT" && signal != "KILL" {
		return errors.New("unsupported process signal")
	}
	// Linux Engine exec starts a session leader. Negative PID selects that process group.
	const control = `kill "-$1" "-$2"`
	q, err := p.client.attach(ctx, p.container, []string{"/bin/sh", "-c", control, "omw", signal, strconv.Itoa(p.pid)}, nil, false, false)
	if err != nil {
		return err
	}
	defer q.Close()
	if _, err = io.Copy(io.Discard, q.reader); err != nil {
		return err
	}
	code, err := q.ExitCode(ctx)
	if err != nil {
		return err
	}
	if code != 0 {
		return errors.New("process group unavailable")
	}
	return nil
}

// Resize changes an attached terminal's dimensions through its immutable exec ID.
func (p *Process) Resize(ctx context.Context, rows, cols int) error {
	if !p.tty {
		return errors.New("not a terminal")
	}
	return p.client.request(ctx, http.MethodPost, fmt.Sprintf("/exec/%s/resize?h=%d&w=%d", p.id, rows, cols), nil, nil)
}
