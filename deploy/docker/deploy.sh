#!/bin/bash
# Run on the server; pull must succeed before the current application is stopped.
set -euo pipefail
umask 077
registry_user=${1:?GHCR username is required}
image=${2:?Release image is required}
transport=${3:-registry}
cd -- "$(dirname -- "$0")"
deployment_env=.env
if [[ ! -f "$deployment_env" && -f .env.local ]]; then
  deployment_env=.env.local
fi
agent_env=.env.agent
compose=(docker compose --env-file "$deployment_env" --env-file "$agent_env" -f compose.yaml)
if [[ -f compose.override.yaml ]]; then
  compose+=(-f compose.override.yaml)
fi

on_error() {
  status=$?
  trap - ERR
  printf 'Deployment failed at line %s (exit %s)\n' "$1" "$status" >&2
  # Application logs stay on the server; they can contain credentials or mail data.
  "${compose[@]}" ps || true
  exit "$status"
}
trap 'on_error "$LINENO"' ERR

if [[ ! -f "$deployment_env" ]]; then
  printf 'Missing deployment configuration: create %s/.env with DATABASE_URL and REDIS_ADDR\n' "$PWD" >&2
  exit 1
fi
# Keep the selected daemon when switching to an isolated registry login directory.
docker_host=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
export DOCKER_HOST="$docker_host"
unset DOCKER_CONTEXT
auth_dir=$(mktemp -d)
trap 'rm -rf -- "$auth_dir"' EXIT
plugin_dir=${DOCKER_CONFIG:-$HOME/.docker}/cli-plugins
if test -d "$plugin_dir"; then
  plugin_dir=$(cd -- "$plugin_dir" && pwd)
  ln -s "$plugin_dir" "$auth_dir/cli-plugins"
fi
export DOCKER_CONFIG="$auth_dir"
if [[ "$transport" == registry ]]; then
  docker login ghcr.io --username "$registry_user" --password-stdin
fi

# Persist the service credential on the deployment host and share the volume's real host path with Docker.
if [[ ! -e "$agent_env" ]]; then
  token=$(od -An -v -N32 -tx1 /dev/urandom | tr -d '[:space:]')
  [[ "$token" =~ ^[0-9a-f]{64}$ ]]
  token_file=$(mktemp "$agent_env.XXXXXX")
  printf 'WORKSPACE_STORAGE_TOKEN=%s\n' "$token" > "$token_file"
  mv -- "$token_file" "$agent_env"
fi
workspace_volume=${OMW_WORKSPACES_VOLUME:-oh-my-workbench-workspaces}
docker volume create "$workspace_volume" >/dev/null
WORKSPACES_HOST_ROOT=$(docker volume inspect "$workspace_volume" --format '{{.Mountpoint}}')
export OMW_WORKSPACES_VOLUME="$workspace_volume" WORKSPACES_HOST_ROOT

"${compose[@]}" config --quiet
if [[ "$transport" == registry ]]; then
  "${compose[@]}" pull
  docker pull "${image}-sandbox"
else
  "${compose[@]}" pull docker-socket-proxy
  docker image inspect "${image}-sandbox" >/dev/null
fi
expected_id=$(docker image inspect "$image" --format '{{.Id}}')
expected_storage_id=$(docker image inspect "${image}-storage" --format '{{.Id}}')
# Verify the storage user can write the same volume that the sandboxes will mount.
"${compose[@]}" run --rm --no-deps --entrypoint /bin/sh workspace-storage -ec 'test -w /data/workspaces'
# Validate persisted database keys before replacing the current application.
"${compose[@]}" run --rm --no-deps --entrypoint /usr/local/bin/flowly-api app notes-key-check
"${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 180

container=$("${compose[@]}" ps -q app)
storage_container=$("${compose[@]}" ps -q workspace-storage)
test -n "$container"
test -n "$storage_container"
actual_id=$(docker inspect "$container" --format '{{.Image}}')
actual_storage_id=$(docker inspect "$storage_container" --format '{{.Image}}')
health=$(docker inspect "$container" --format '{{.State.Health.Status}}')
test "$actual_id" = "$expected_id"
test "$actual_storage_id" = "$expected_storage_id"
test "$health" = healthy
docker exec "$container" /usr/local/bin/flowly-healthcheck
docker exec "$container" curl --fail --silent --show-error --max-time 5 http://127.0.0.1:8080/ >/dev/null
"${compose[@]}" ps
printf 'Deployed %s (%s)\n' "$image" "$expected_id"
