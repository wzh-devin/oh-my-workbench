FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS web
WORKDIR /src/web
RUN npm install -g pnpm@12.6.0
COPY sdk/rules/core ../sdk/rules/core
COPY sdk/rules/react ../sdk/rules/react
COPY sdk/ui ../sdk/ui
COPY sdk/verification/web ../sdk/verification/web
COPY web/package.json web/pnpm-lock.yaml ./
RUN --mount=type=cache,target=/pnpm/store pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY web/ ./
COPY api/contracts/ ../api/contracts/
# Reuse the frozen installation above without a second package-manager install.
RUN --network=none npm run typecheck && npm run build

FROM --platform=$BUILDPLATFORM golang:1.26.5-alpine AS api
WORKDIR /src/api
COPY sdk/rules/go ../sdk/rules/go
COPY sdk/verification/go ../sdk/verification/go
COPY api/go.mod api/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY api/ ./
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build go vet ./... && go run ./cmd/actions > /actions.json
ARG TARGETARCH
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build,sharing=locked GOMAXPROCS=2 CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /assets .

FROM scratch
WORKDIR /app
COPY omw.json /app/omw.json
COPY --from=api /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=api /assets /app/assets
COPY --from=api /actions.json /app/actions.json
COPY --from=web /src/web/dist /app/web
LABEL org.omw.actions="/app/actions.json"
USER 65534:65534
ENTRYPOINT ["/app/assets"]
