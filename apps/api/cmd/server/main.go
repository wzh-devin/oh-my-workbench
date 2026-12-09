package main

import (
	"context"
	"fmt"
	"os"

	"github.com/devin/oh-my-workbench/api/internal/app"
	"github.com/devin/oh-my-workbench/api/internal/platform/agentruntime"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
)

// main runs the API or executes a deployment check.
func main() {
	if len(os.Args) > 1 {
		var err error
		switch os.Args[1] {
		case "notes-key-check":
			err = app.PrepareNotesKeys()
		case "agent-runtime-check":
			err = checkRuntime()
		default:
			err = fmt.Errorf("未知命令: %s", os.Args[1])
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	os.Exit(logging.Run("api", app.Run))
}

// checkRuntime probes the Runtime over the same Unix socket used by the API.
func checkRuntime() error {
	client, err := agentruntime.NewClient(agentruntime.SocketPath())
	if err != nil {
		return err
	}
	defer client.Close()
	return client.Health(context.Background())
}
