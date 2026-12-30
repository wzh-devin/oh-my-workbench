#!/bin/bash
# Transfer exactly the three manifests from this run without giving the host registry credentials.
set -euo pipefail
# shellcheck source=deploy/docker/ssh.sh
source deploy/docker/ssh.sh
read -r -a digests <<< "${SANDBOX_DIGESTS:?}"
[[ ${#digests[@]} == 3 ]] || fail 'Expected three sandbox images'
remote=(ssh "${ssh_options[@]}" "$target")
platform=$("${remote[@]}" "docker version --format '{{.Server.Os}}/{{.Server.Arch}}'")
[[ "$platform" == linux/amd64 || "$platform" == linux/arm64 ]] || fail 'Unsupported deployment platform'

export DOCKER_CONFIG="$ssh_dir/docker"
printf '%s\n' "$GHCR_TOKEN" | docker login ghcr.io --username "$GHCR_USER" --password-stdin
staged=()
for digest in "${digests[@]}"; do
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail 'Invalid sandbox digest'
  ref="ghcr.io/wzh-devin/omw-sandbox@$digest"
  docker pull --platform "$platform" "$ref"
  candidate="omw-sandbox-stage:${digest#sha256:}"
  docker tag "$ref" "$candidate"
  staged+=("$candidate")
done
# Loading staging tags leaves the live presets intact even if SSH is interrupted.
docker image save "${staged[@]}" | gzip -1 | "${remote[@]}" 'docker image load'
printf -v command 'bash -s -- %q %q %q %q' "$DEPLOY_PATH" "${staged[@]}"
"${remote[@]}" "$command" < deploy/sandbox/install.sh
