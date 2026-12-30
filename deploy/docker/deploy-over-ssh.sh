#!/bin/bash
# Run on the Actions runner and upload the deployment scripts and Compose definition.
set -euo pipefail
# shellcheck source=deploy/docker/system-images.sh
source deploy/docker/system-images.sh

: "${APP_IMAGE:?}"
# shellcheck source=deploy/docker/ssh.sh
source deploy/docker/ssh.sh
transport=${IMAGE_TRANSPORT:-registry}
[[ "$APP_IMAGE" =~ ^ghcr\.io/[a-z0-9._-]+/[a-z0-9._-]+:v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'Invalid release image'
[[ "$transport" == registry || "$transport" == ssh ]] || fail 'Invalid image transport'

# Preload the server's platform on a manual redeployment if it cannot download from GHCR.
if [[ "$transport" == ssh ]]; then
  platform=$(ssh "${ssh_options[@]}" "$target" "docker version --format '{{.Server.Os}}/{{.Server.Arch}}'")
  [[ "$platform" == linux/amd64 || "$platform" == linux/arm64 ]] || fail 'Unsupported deployment platform'
  export DOCKER_CONFIG="$ssh_dir/docker"
  printf '%s\n' "$GHCR_TOKEN" | docker login ghcr.io --username "$GHCR_USER" --password-stdin
  images=("$APP_IMAGE" "${APP_IMAGE}-storage")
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
