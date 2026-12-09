# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM golang:1.26.5-alpine AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY apps/workspace-storage/go.mod apps/workspace-storage/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY apps/workspace-storage/ ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/workspace-storage .

FROM debian:bookworm-slim
RUN groupadd -g 1000 workspace && useradd -m -u 1000 -g 1000 -s /usr/sbin/nologin workspace \
    && install -d -o 1000 -g 1000 -m 0750 /data/workspaces
COPY --from=build /out/workspace-storage /usr/local/bin/workspace-storage

USER workspace
EXPOSE 19080
ENTRYPOINT ["/usr/local/bin/workspace-storage"]