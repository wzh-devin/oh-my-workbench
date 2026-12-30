package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"log"
	"net/http"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// registerSystemBuilds exposes only the bundled projects over the existing private control socket.
func registerSystemBuilds(mux *http.ServeMux, image, root, apps, group string) {
	allowed := strings.Split(apps, ",")
	slots := make(chan struct{}, 2)
	for _, op := range []string{subapp.NodeValidate, subapp.NodeCheck, subapp.NodePreview, subapp.NodeBuildSource} {
		mux.HandleFunc("POST /"+op, func(w http.ResponseWriter, r *http.Request) {
			var input subapp.NodeBuild
			if protocol.Decode(http.MaxBytesReader(w, r.Body, 32<<10), &input) != nil ||
				!slices.Contains(allowed, input.Slug) || !subapp.SlugPattern.MatchString(input.Slug) ||
				input.Source.Kind != subapp.SourceLocal || input.Source.Root != filepath.Join(root, input.Slug) ||
				input.Source.Validate() != nil || (op == subapp.NodeBuildSource && !input.ValidRevision()) {
				http.Error(w, "invalid system application request", http.StatusBadRequest)
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 20*time.Minute)
			defer cancel()
			control := http.NewResponseController(w)
			// Building can exceed the normal deployer's eleven-minute write deadline.
			if err := control.SetWriteDeadline(time.Now().Add(21 * time.Minute)); err != nil {
				http.Error(w, "cannot set build deadline", http.StatusInternalServerError)
				return
			}
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			case <-ctx.Done():
				http.Error(w, "builder busy", http.StatusServiceUnavailable)
				return
			}
			args := []string{"-system-operation", op, "-projects", root, "-id", input.Slug}
			const tool = "/usr/local/bin/app-build"
			// Read-only checks share the release snapshot and never start a Docker container.
			cmd := exec.CommandContext(ctx, tool, args...)
			if op == subapp.NodeBuildSource {
				name := "omw-app-build-" + rand.Text()
				run := []string{"run", "--name", name, "--rm", "--pull=never", "--network=none", "--read-only",
					"--tmpfs", "/tmp:size=512m,mode=1777,noexec,nosuid", "--cap-drop=ALL", "--security-opt=no-new-privileges",
					"--user", "1001:1001", "--group-add", group, "-e", "HOME=/tmp",
					"-v", "/var/run/docker.sock:/var/run/docker.sock", "--entrypoint", tool, image}
				cmd = exec.CommandContext(ctx, "docker", append(append(run, args...), "-revision", input.Revision)...)
				// Forward cancellation to the one-shot container before killing the CLI.
				cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
				cmd.WaitDelay = 5 * time.Second
			}
			w.Header().Set("Content-Type", subapp.NodeProgressStream)
			cmd.Stdout = buildOutput{w, control}
			if err := cmd.Run(); err != nil {
				log.Printf("system application %s %s: %v", input.Slug, op, err)
				if err := json.NewEncoder(w).Encode(subapp.NodeResult{Error: "系统应用任务执行失败，请检查部署节点"}); err != nil {
					log.Print("cannot send build failure: ", err)
				}
			}
		})
	}
}

type buildOutput struct {
	response http.ResponseWriter
	control  *http.ResponseController
}

// Write forwards progress without waiting for the worker to exit.
func (out buildOutput) Write(p []byte) (int, error) {
	n, err := out.response.Write(p)
	if err == nil {
		err = out.control.Flush()
	}
	return n, err
}
