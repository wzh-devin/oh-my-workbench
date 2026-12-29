package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"regexp"
	"strings"
)

var (
	buildVertex = regexp.MustCompile(`^(#[0-9]{1,6}) (.+)$`)
	instruction = regexp.MustCompile(`^\[(?:[^\]]+ )?([0-9]{1,4}/[0-9]{1,4})\] (FROM|RUN|COPY|ADD|WORKDIR|ENV|ARG|USER|LABEL|ENTRYPOINT|CMD|EXPOSE)(?: |$)`)
	buildAction = regexp.MustCompile(`^(?:--mount=\S+ )*((?:npm|pnpm|yarn|bun) (?:ci|install|run build|build|fetch)|go (?:build|mod download|test)|(?:pip3?|apt-get|apk) (?:install|update|add)|cargo build|mvn package)(?: |$)`)
	duration    = regexp.MustCompile(`^DONE ([0-9]{1,5}(?:\.[0-9]{1,3})?s)$`)
	exitCode    = regexp.MustCompile(`exit code: ([0-9]{1,3})$`)
	pullLayer   = regexp.MustCompile(`^([0-9a-f]{12}): (Pulling fs layer|Already exists|Download complete|Pull complete)$`)
)

// dockerProgress translates only known Docker events. Arguments, paths and RUN output can contain credentials.
func dockerProgress(line string) string {
	if layer := pullLayer.FindStringSubmatch(line); layer != nil {
		return "镜像层 " + layer[1] + " · " + layer[2]
	}
	vertex := buildVertex.FindStringSubmatch(line)
	if vertex == nil {
		return ""
	}
	id, detail := vertex[1]+"  ", vertex[2]
	if step := instruction.FindStringSubmatch(detail); step != nil {
		label := fmt.Sprintf("%s[%s] %s", id, step[1], step[2])
		if step[2] == "RUN" {
			if action := buildAction.FindStringSubmatch(detail[len(step[0]):]); action != nil {
				label += " " + action[1]
			}
		}
		return label
	}
	switch {
	case strings.HasPrefix(detail, "[internal] load build definition"):
		return id + "读取 Dockerfile"
	case strings.HasPrefix(detail, "[internal] load metadata"):
		return id + "读取基础镜像信息"
	case strings.HasPrefix(detail, "[internal] load build context"):
		return id + "加载构建上下文"
	case strings.HasPrefix(detail, "[internal] load .dockerignore"):
		return id + "读取 .dockerignore"
	case detail == "exporting to image":
		return id + "导出镜像"
	case detail == "CACHED":
		return id + "命中缓存"
	case strings.HasPrefix(detail, "DONE "):
		if elapsed := duration.FindStringSubmatch(detail); elapsed != nil {
			return id + "完成 · " + elapsed[1]
		}
		return id + "完成"
	case strings.HasPrefix(detail, "ERROR:"):
		if code := exitCode.FindStringSubmatch(detail); code != nil {
			return id + "执行失败 · 退出码 " + code[1]
		}
		return id + "执行失败"
	case detail == "CANCELED":
		return id + "已取消"
	}
	return ""
}

// runWithProgress drains both streams, discarding oversized lines without blocking the child process.
func runWithProgress(cmd *exec.Cmd, report func(string)) error {
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	cmd.Stderr = cmd.Stdout
	if err := cmd.Start(); err != nil {
		return err
	}
	reader := bufio.NewReader(pipe)
	var continued bool
	for {
		line, more, err := reader.ReadLine()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return errors.Join(err, pipe.Close(), cmd.Wait())
		}
		if !continued && !more {
			if message := dockerProgress(string(line)); message != "" {
				report(message)
			}
		}
		continued = more
	}
	return cmd.Wait()
}
