#!/bin/bash
# Run on the Actions runner; the Compose file, Traefik entrypoint and server script are uploaded.
set -euo pipefail

: "${APP_IMAGE:?}"
# shellcheck source=deploy/docker/ssh.sh
source deploy/docker/ssh.sh
[[ "$APP_IMAGE" =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._-]+:v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'Invalid release image'

mkdir "$ssh_dir/release"
sed "s|\${WORKBENCH_IMAGE:-ghcr\.io/wzh-devin/oh-my-workbench:latest}|$APP_IMAGE|g" deploy/docker/compose.yaml > "$ssh_dir/release/compose.yaml"
cp deploy/docker/traefik.sh "$ssh_dir/release/traefik.sh"
cp deploy/docker/deploy.sh "$ssh_dir/release/deploy.sh"
printf -v remote_path '%q' "$DEPLOY_PATH"
COPYFILE_DISABLE=1 tar -C "$ssh_dir/release" -cf - compose.yaml traefik.sh deploy.sh |
  ssh "${ssh_options[@]}" "$target" "mkdir -p -- $remote_path && tar -xf - -C $remote_path"

printf -v remote_command 'bash %q %q %q' "$DEPLOY_PATH/deploy.sh" "$GHCR_USER" "$APP_IMAGE"
printf '%s\n' "$GHCR_TOKEN" | ssh "${ssh_options[@]}" "$target" "$remote_command"
