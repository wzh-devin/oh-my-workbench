# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM golang:1.26.5-alpine AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY apps/sandbox-daemon/go.mod apps/sandbox-daemon/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY apps/sandbox-daemon/ ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/sandbox-daemon .

FROM debian:bookworm-slim
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash ca-certificates curl git ripgrep python3 python3-pip \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1000 sandbox && useradd -m -u 1000 -g 1000 -s /bin/bash sandbox \
    && install -d -o 1000 -g 1000 -m 0750 /workspace /var/lib/omw/jobs

COPY --from=build /out/sandbox-daemon /usr/local/bin/sandbox-daemon

WORKDIR /workspace
USER sandbox
EXPOSE 19090
ENTRYPOINT ["/usr/local/bin/sandbox-daemon"]
