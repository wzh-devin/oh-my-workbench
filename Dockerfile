# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS web-build
WORKDIR /src
RUN npm install --global pnpm@12.6.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/rules/core/package.json packages/rules/core/package.json
COPY packages/rules/react/package.json packages/rules/react/package.json
COPY apps/api/package.json apps/api/package.json
COPY packages/agent-tools/package.json packages/agent-tools/package.json
RUN --mount=type=cache,id=flowly-pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY apps/web/ apps/web/
COPY packages/ui/src/ packages/ui/src/
COPY packages/rules/core/src/ packages/rules/core/src/
COPY packages/rules/react/src/ packages/rules/react/src/
COPY packages/agent-tools/ packages/agent-tools/
COPY CHANGELOG.md ./
COPY scripts/changelog.mjs scripts/changelog.d.mts scripts/
ARG APP_VERSION
RUN pnpm --filter @workbench/web build

FROM node:22-bookworm-slim AS agent-runtime
WORKDIR /src
RUN npm install --global pnpm@12.6.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/agent-runtime/package.json apps/agent-runtime/package.json
COPY packages/agent-tools/package.json packages/agent-tools/package.json
RUN --mount=type=cache,id=flowly-pnpm,target=/pnpm/store \
    pnpm --filter @workbench/agent-runtime... install --prod --frozen-lockfile --store-dir=/pnpm/store
COPY apps/agent-runtime/src/ apps/agent-runtime/src/
COPY packages/agent-tools/src/ packages/agent-tools/src/
COPY contracts/agent-runtime/v1/runtime.proto contracts/agent-runtime/v1/

FROM --platform=$BUILDPLATFORM golang:1.26.5-alpine AS api-build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src/apps/api
COPY packages/rules/go/ /src/packages/rules/go/
COPY apps/api/go.mod apps/api/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY apps/api/ ./
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/flowly-api ./cmd/server \
    && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/deployer ./cmd/deployer \
    && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/app-build ./cmd/app-build \
    && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/asset-renderer ./cmd/asset-renderer

FROM docker:28-cli@sha256:625d9431a9f54c5a2bc90f24f0e1c3d55b1349fd857dd85035f98c2c9acbdd4d AS docker-cli

# Office conversion, PDF tools and CJK fonts ship with the application.
FROM gotenberg/gotenberg:8.38.1
LABEL org.opencontainers.image.title="oh-my-workbench" \
      org.opencontainers.image.description="Personal workbench with built-in file previews" \
      org.opencontainers.image.source="https://github.com/wzh-devin/oh-my-workbench" \
      org.opencontainers.image.authors="devin" \
      org.opencontainers.image.version="local" \
      org.opencontainers.image.licenses="MIT"
USER root
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
       nginx libvips-tools ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY --from=api-build /out/flowly-api /out/deployer /out/app-build /out/asset-renderer /usr/local/bin/
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
COPY --from=web-build /src/apps/web/dist/ /app/web/
COPY --from=agent-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=agent-runtime /src/ /app/agent/
COPY LICENSE /usr/share/doc/oh-my-workbench/LICENSE
COPY deploy/docker/nginx.conf /etc/flowly/nginx.conf
COPY --chmod=755 deploy/docker/entrypoint.sh /usr/local/bin/flowly-entrypoint
COPY --chmod=755 deploy/docker/healthcheck.sh /usr/local/bin/flowly-healthcheck
ENV HOME=/tmp/flowly GIN_MODE=release AGENT_RUNTIME_SOCKET=/tmp/flowly/agent-runtime/runtime.sock
WORKDIR /app/apps/api
RUN install -d -o gotenberg -g gotenberg -m 0750 logs data data/sub-apps
# The API and its isolated builder read the same release snapshot. Nothing here runs an app build.
COPY system-apps/ /opt/omw-system/
VOLUME ["/app/apps/api/logs", "/app/apps/api/data/sub-apps"]
USER gotenberg
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=15s --start-period=90s --retries=3 \
    CMD ["/usr/local/bin/flowly-healthcheck"]
ENTRYPOINT ["/usr/bin/tini", "-g", "--", "/usr/local/bin/flowly-entrypoint"]
