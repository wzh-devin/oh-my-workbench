package main

import (
	"archive/tar"
	"context"
	"errors"
	"io"
	"os"
	"os/signal"
	"syscall"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/platform/buildsandbox"
)

type buildCheck struct {
	socket, command string
	environment     protocol.Environment
}

// run checks a private copy of the exact staged context. The image builder receives no changes from the check.
func (check buildCheck) run(dir string) (result error) {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	input, output := io.Pipe()
	go func() {
		archive := tar.NewWriter(output)
		err := archive.AddFS(os.DirFS(dir))
		output.CloseWithError(errors.Join(err, archive.Close()))
	}()
	defer input.Close()
	return (buildsandbox.Task{
		Socket: check.socket, Command: check.command, Environment: check.environment, Source: input,
		Log: func(_ string, data string) error { _, err := io.WriteString(os.Stderr, data); return err },
	}).Run(ctx)
}
