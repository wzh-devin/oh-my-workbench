#!/bin/bash
# Run on the server; pull must succeed before the current application is stopped.
set -euo pipefail
umask 077
registry_user=${1:?GHCR username is required}
image=${2:?Release image is required}
transport=${3:-registry}
cd -- "$(dirname -- "$0")"
# shellcheck source=deploy/docker/system-images.sh
source ./system-images.sh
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

# Persist the service credentials on the deployment host. The home token is distinct from the workspace token.
new_token() {
  local token
  token=$(od -An -v -N32 -tx1 /dev/urandom | tr -d '[:space:]')
  [[ "$token" =~ ^[0-9a-f]{64}$ ]]
  printf '%s' "$token"
}
touch -- "$agent_env"
for key in WORKSPACE_STORAGE_TOKEN AGENT_HOME_TOKEN; do
  if ! grep -q "^$key=" "$agent_env"; then
    token_file=$(mktemp "$agent_env.XXXXXX")
    { cat -- "$agent_env"; printf '%s=%s\n' "$key" "$(new_token)"; } > "$token_file"
    mv -- "$token_file" "$agent_env"
  fi
done

# One agent home per instance. Docker binds subdirectories of this same host path into sandboxes.
OMW_HOME_HOST=${OMW_HOME_HOST:-/srv/oh-my-workbench/omw}
[[ "$OMW_HOME_HOST" == /* ]]
export OMW_HOME_HOST
# Keep uploaded release files outside the application container.
SUB_APP_HOST_ROOT=${SUB_APP_HOST_ROOT:-/srv/oh-my-workbench/sub-apps}
[[ "$SUB_APP_HOST_ROOT" == /* ]]
export SUB_APP_HOST_ROOT
storage_image="${image}-storage"
# Complete all downloads before stopping the old services for the one-time migration.
"${compose[@]}" config --quiet
if [[ "$transport" == registry ]]; then
  "${compose[@]}" pull
else
  "${compose[@]}" pull traefik
fi
# Bootstrap a fresh host once. Routine workbench releases keep the installed sandbox versions.
for preset in ghcr.io/wzh-devin/omw-sandbox:{workspace,latest,toolchain}; do
  if ! docker image inspect "$preset" >/dev/null 2>&1; then
    if [[ "$transport" == ssh ]]; then
      echo "Missing $preset. Deploy the sandbox images first." >&2
      exit 1
    fi
    docker pull "$preset"
  fi
done
expected_id=$(docker image inspect "$image" --format '{{.Id}}')
expected_storage_id=$(docker image inspect "${image}-storage" --format '{{.Id}}')
platform=$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')
load_system_images "$image" "$transport" "$platform"
if ((${#system_images[@]})); then
  install_system_bundles "$auth_dir/metadata"
fi

home_tool=(docker run --rm --user 0 --network none --entrypoint /bin/sh -v "$OMW_HOME_HOST:/data/omw" "$storage_image" -ec)
"${home_tool[@]}" 'install -d -o 1000 -g 1000 -m 0750 /data/omw'
# The API owns the release directory. The deployer verifies releases through a read-only bind.
docker run --rm --user 0 --network none --entrypoint /bin/sh -v "$SUB_APP_HOST_ROOT:/data/sub-apps" "$storage_image" \
  -ec 'install -d -o 1001 -g 1001 -m 0750 /data/sub-apps /data/sub-apps/releases /data/sub-apps/traefik'

# Verify the storage user can write the same volume that the sandboxes will mount.
"${compose[@]}" run --rm --no-deps --entrypoint /bin/sh workspace-storage -ec 'test -w /data/omw'
# One-time move from the legacy workspaces volume. Old volumes stay untouched for rollback.
legacy_volume=${OMW_WORKSPACES_VOLUME:-oh-my-workbench-workspaces}
layout_marker=$("${home_tool[@]}" 'test -e /data/omw/.layout-v1 && echo present || true')
if [[ "$layout_marker" != present ]] && docker volume inspect "$legacy_volume" >/dev/null 2>&1; then
  # Both writers must stop before any workspace is copied.
  "${compose[@]}" stop app workspace-storage
  legacy_root=$(docker volume inspect "$legacy_volume" --format '{{.Mountpoint}}')
  # The host mountpoint is root-owned. Collect the copied workspace keys inside the container.
  legacy_keys=$(docker run --rm --user 0 --network none --entrypoint /bin/sh -v "$legacy_volume:/legacy:ro" -v "$OMW_HOME_HOST:/data/omw" "$storage_image" -ec '
    install -d -o 1000 -g 1000 -m 0750 /data/omw/workspaces /data/omw/state /data/omw/state/jobs
    # An unused legacy volume leaves the glob unexpanded.
    for dir in /legacy/*/; do
      test -d "$dir" || continue
      key=$(basename "$dir")
      test ! -e "/data/omw/workspaces/$key" || { echo "target exists: $key" >&2; exit 1; }
      cp -a "$dir" "/data/omw/workspaces/$key"
      printf "%s\n" "$key"
    done')
  # Job volumes were named after the legacy bind path of each workspace.
  for key in $legacy_keys; do
    [[ "$key" =~ ^[A-Za-z0-9_-]+$ ]] || continue
    job_volume="omw-jobs-$(printf '%s' "$legacy_root/$key" | sha256sum | cut -d' ' -f1)"
    if docker volume inspect "$job_volume" >/dev/null 2>&1; then
      docker run --rm --user 0 --network none --entrypoint /bin/sh -v "$job_volume:/jobs:ro" -v "$OMW_HOME_HOST:/data/omw" "$storage_image" -ec \
        "install -d -o 1000 -g 1000 -m 0750 /data/omw/state/jobs/$key && cp -a /jobs/. /data/omw/state/jobs/$key/"
    fi
  done
fi
if [[ "$layout_marker" != present ]]; then
  "${home_tool[@]}" 'touch /data/omw/.layout-v1 && chown 1000:1000 /data/omw/.layout-v1'
fi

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
