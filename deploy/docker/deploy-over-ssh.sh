#!/bin/bash
# Run on the Actions runner and upload the deployment scripts and Compose definition.
set -euo pipefail
# shellcheck source=deploy/docker/system-images.sh
source deploy/docker/system-images.sh

: "${APP_IMAGE:?}"
: "${DEPLOY_HOST:?}"
: "${DEPLOY_USER:?}"
: "${DEPLOY_KNOWN_HOSTS:?}"
: "${DEPLOY_PATH:?}"
: "${GHCR_USER:?}"
: "${GHCR_TOKEN:?}"
DEPLOY_PORT=${DEPLOY_PORT:-22}
transport=${IMAGE_TRANSPORT:-registry}

fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ "$APP_IMAGE" =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._-]+:v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'Invalid release image'
[[ "$transport" == registry || "$transport" == ssh ]] || fail 'Invalid image transport'
[[ "$DEPLOY_USER" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$ ]] || fail 'Invalid SSH user'
[[ "$DEPLOY_PATH" == /* && "$DEPLOY_PATH" != / && ! "$DEPLOY_PATH" =~ [[:cntrl:]] ]] || fail 'DEPLOY_PATH must be an absolute application directory'
[[ "$DEPLOY_PORT" =~ ^[0-9]{1,5}$ ]] || fail 'Invalid SSH port'
((10#$DEPLOY_PORT >= 1 && 10#$DEPLOY_PORT <= 65535)) || fail 'SSH port must be between 1 and 65535'

umask 077
ssh_dir=$(mktemp -d)
trap 'rm -rf -- "$ssh_dir"' EXIT
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$ssh_dir/known_hosts"

ssh_options=(-T -p "$DEPLOY_PORT" -o StrictHostKeyChecking=yes
  -o GlobalKnownHostsFile=/dev/null
  -o "UserKnownHostsFile=$ssh_dir/known_hosts"
  -o ConnectTimeout=15 -o ServerAliveInterval=30 -o ServerAliveCountMax=4)
if [[ -n "${DEPLOY_SSH_KEY:-}" ]]; then
  printf '%s\n' "$DEPLOY_SSH_KEY" | tr -d '\r' > "$ssh_dir/key"
  ssh-keygen -y -P '' -f "$ssh_dir/key" >/dev/null
  ssh_options+=(-i "$ssh_dir/key" -o BatchMode=yes -o IdentitiesOnly=yes)
elif [[ -n "${DEPLOY_PASSWORD:-}" ]]; then
  # Askpass preserves stdin for the tar upload and registry token.
  cat > "$ssh_dir/askpass" <<'ASKPASS'
#!/bin/sh
printf '%s\n' "$DEPLOY_PASSWORD"
ASKPASS
  chmod 700 "$ssh_dir/askpass"
  export SSH_ASKPASS="$ssh_dir/askpass" SSH_ASKPASS_REQUIRE=force
  ssh_options+=(-o BatchMode=no -o PreferredAuthentications=password -o NumberOfPasswordPrompts=1)
else
  fail 'Set DEPLOY_PASSWORD or DEPLOY_SSH_KEY'
fi
target="$DEPLOY_USER@$DEPLOY_HOST"

# Preload the server's platform on a manual redeployment if it cannot download from GHCR.
if [[ "$transport" == ssh ]]; then
  platform=$(ssh "${ssh_options[@]}" "$target" "docker version --format '{{.Server.Os}}/{{.Server.Arch}}'")
  [[ "$platform" == linux/amd64 || "$platform" == linux/arm64 ]] || fail 'Unsupported deployment platform'
  export DOCKER_CONFIG="$ssh_dir/docker"
  printf '%s\n' "$GHCR_TOKEN" | docker login ghcr.io --username "$GHCR_USER" --password-stdin
  images=("$APP_IMAGE" "${APP_IMAGE}-storage" "${APP_IMAGE}-sandbox" "${APP_IMAGE}-sandbox-workspace" "${APP_IMAGE}-sandbox-toolchain")
  for image in "${images[@]}"; do
    docker pull --platform "$platform" "$image"
  done
  load_system_images "$APP_IMAGE" export "$platform"
  docker image save "${images[@]}" "${system_images[@]}" | gzip -1 |
    ssh "${ssh_options[@]}" "$target" 'docker image load'
fi

mkdir "$ssh_dir/release"
sed "s|\${WORKBENCH_IMAGE:-ghcr\.io/wzh-devin/oh-my-workbench:latest}|$APP_IMAGE|g" deploy/docker/compose.yaml > "$ssh_dir/release/compose.yaml"
cp deploy/docker/traefik.sh "$ssh_dir/release/traefik.sh"
cp deploy/docker/deploy.sh "$ssh_dir/release/deploy.sh"
cp deploy/docker/system-images.sh "$ssh_dir/release/system-images.sh"
printf -v remote_path '%q' "$DEPLOY_PATH"
COPYFILE_DISABLE=1 tar -C "$ssh_dir/release" -cf - compose.yaml traefik.sh deploy.sh system-images.sh |
  ssh "${ssh_options[@]}" "$target" "mkdir -p -- $remote_path && tar -xf - -C $remote_path"

printf -v remote_command 'bash %q %q %q %q' "$DEPLOY_PATH/deploy.sh" "$GHCR_USER" "$APP_IMAGE" "$transport"
if [[ "$transport" == ssh ]]; then
  ssh "${ssh_options[@]}" "$target" "$remote_command" </dev/null
else
  printf '%s\n' "$GHCR_TOKEN" | ssh "${ssh_options[@]}" "$target" "$remote_command"
fi
