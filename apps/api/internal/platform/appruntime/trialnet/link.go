// Package trialnet owns the fixed private listeners shared by the isolated node worker and its relay.
package trialnet

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/netip"
	"time"

	"golang.org/x/sync/errgroup"
)

const (
	SubnetEnv    = "OMW_TRIAL_SUBNET"
	UpstreamEnv  = "OMW_TRIAL_UPSTREAM"
	HealthEnv    = "OMW_TRIAL_HEALTH"
	PostgresEnv  = "OMW_TRIAL_POSTGRES"
	IngressPort  = 8080
	PostgresPort = 5432
)

// Forward limits concurrent streams per direction and never interprets client data as routing instructions.
func Forward(ctx context.Context, bind netip.AddrPort, target string) error {
	ln, err := net.Listen("tcp4", bind.String())
	if err != nil {
		return err
	}
	defer ln.Close()
	stop := context.AfterFunc(ctx, func() { ln.Close() })
	defer stop()
	permits := make(chan struct{}, 64)
	for {
		src, err := ln.Accept()
		if err != nil {
			return err
		}
		select {
		case permits <- struct{}{}:
			go func() {
				defer func() { <-permits }()
				defer src.Close()
				if err := stream(src, target); err != nil && !errors.Is(err, net.ErrClosed) {
					log.Printf("link %s: %v", bind, err)
				}
			}()
		default:
			src.Close()
		}
	}
}

// stream preserves half-closes and end-to-end TLS. Bound the life of abandoned rehearsal connections.
func stream(src net.Conn, target string) error {
	dst, err := net.DialTimeout("tcp4", target, 3*time.Second)
	if err != nil {
		return err
	}
	defer dst.Close()
	deadline := time.Now().Add(5 * time.Minute)
	if err := src.SetDeadline(deadline); err != nil {
		return err
	}
	if err := dst.SetDeadline(deadline); err != nil {
		return err
	}
	var copies errgroup.Group
	for _, pair := range [][2]net.Conn{{dst, src}, {src, dst}} {
		copies.Go(func() error {
			if _, err := io.Copy(pair[0], pair[1]); err != nil {
				src.Close()
				dst.Close()
				return fmt.Errorf("copy: %w", err)
			}
			return pair[0].(*net.TCPConn).CloseWrite()
		})
	}
	return copies.Wait()
}
