// Command deployer hosts the sandbox runtime and executor on a private Unix socket.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/executor"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/deployer/runtime"
	"github.com/gin-gonic/gin"
)

// main binds typed control routes at startup. Only the trusted worker sees the Docker socket.
func main() {
	root := flag.String("root", "", "private deployment state")
	socket := flag.String("socket", "/var/run/docker.sock", "local Docker socket")
	listen := flag.String("listen", "", "private control socket")
	uid := flag.Int("api-uid", os.Geteuid(), "allowed API user")
	flag.Parse()
	if !filepath.IsAbs(*socket) || !filepath.IsAbs(*root) || !filepath.IsAbs(*listen) {
		log.Fatal("absolute paths required")
	}
	for _, dir := range []string{*root, filepath.Dir(*listen)} {
		info, err := os.Lstat(dir)
		if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 || int(info.Sys().(*syscall.Stat_t).Uid) != os.Geteuid() {
			log.Fatal("private deployer directory required: ", dir)
		}
	}
	lock, err := os.OpenFile(filepath.Join(*root, "worker.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		log.Fatal(err)
	}
	defer lock.Close()
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		log.Fatal("deployment state already in use")
	}
	engine := docker.NewClient(*socket)
	mux := http.NewServeMux()
	if image := os.Getenv("SYSTEM_BUILD_IMAGE"); image != "" {
		registerSystemBuilds(mux, image, os.Getenv("SYSTEM_APP_SOURCE_ROOT"), os.Getenv("SUB_APP_BUILDER_APPS"), os.Getenv("OMW_DOCKER_GID"))
	}
	gin.SetMode(gin.ReleaseMode)
	manager := &runtime.Manager{Engine: engine, Root: *root, ReleaseRoot: os.Getenv("RELEASE_ROOT")}
	if home := os.Getenv("OMW_HOME_HOST"); home != "" {
		presets := strings.Fields(os.Getenv("SANDBOX_PRESET_IMAGES"))
		manager.Tools, err = runtime.NewTools(home, os.Getenv("SANDBOX_NETWORK"), os.Getenv("SANDBOX_IMAGE"), presets...)
		if err != nil {
			log.Fatal(err)
		}
		manager.Executor = &executor.Pool{Engine: engine, Root: *root, Packages: manager.AgentPackages}
		mux.Handle(protocol.Execution+"/", http.StripPrefix(protocol.Execution, manager.Executor))
	}
	mux.Handle("POST "+protocol.Sandboxes, manager)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := engine.Ping(ctx); err != nil {
			http.Error(w, "engine unavailable", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	if info, err := os.Lstat(*listen); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			log.Fatal("control path is not a socket")
		}
		conn, err := net.DialTimeout("unix", *listen, time.Second)
		if err == nil {
			conn.Close()
			log.Fatal("deployer already running")
		}
		if !errors.Is(err, syscall.ECONNREFUSED) {
			log.Fatal(err)
		}
		if err := os.Remove(*listen); err != nil {
			log.Fatal(err)
		}
	} else if !os.IsNotExist(err) {
		log.Fatal(err)
	}
	ln, err := net.Listen("unix", *listen)
	if err != nil {
		log.Fatal(err)
	}
	defer ln.Close()
	if err := os.Chmod(*listen, 0600); err != nil {
		log.Fatal(err)
	}
	if *uid != os.Geteuid() {
		if err := os.Chown(*listen, *uid, -1); err != nil {
			log.Fatal(err)
		}
		// The API can traverse the read-only control mount but never list or replace worker files.
		if err := os.Chmod(filepath.Dir(*listen), 0711); err != nil {
			log.Fatal(err)
		}
	}
	if manager.Tools != nil {
		go manager.WarmImagePackages()
	}
	server := http.Server{ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 95 * time.Second, WriteTimeout: 11 * time.Minute, IdleTimeout: 30 * time.Second, Handler: mux}
	log.Fatal(server.Serve(ln))
}
