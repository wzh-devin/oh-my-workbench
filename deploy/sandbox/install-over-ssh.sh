#!/bin/bash
# Pull the three pinned images on the node so Docker can reuse its local layers.
set -euo pipefail
# shellcheck source=deploy/docker/ssh.sh
source deploy/docker/ssh.sh
digest='sha256:[0-9a-f]{64}'
[[ "${SANDBOX_DIGESTS:?}" =~ ^$digest\ $digest\ $digest$ ]] || fail 'Expected workspace, latest and toolchain SHA256 digests'
read -r -a digests <<< "$SANDBOX_DIGESTS"
remote=(ssh "${ssh_options[@]}" "$target")
printf -v args '%q ' "$GHCR_USER" "${digests[@]}"
# Read the short-lived token on stdin. Keep it out of process arguments and the host's Docker config.
printf '%s\n' "$GHCR_TOKEN" | "${remote[@]}" "set -- $args"'
  set -eu
  umask 077
  auth=$(mktemp -d)
  trap "rm -rf -- \"$auth\"" EXIT
  timeout 60 docker --config "$auth" login ghcr.io --username "$1" --password-stdin
  shift
  for preset in workspace latest toolchain; do
    ref="ghcr.io/wzh-devin/omw-sandbox@$1"
    echo "Pulling omw-sandbox:$preset on deployment host ($1)"
    timeout -k 10s 12m docker --config "$auth" pull "$ref"
    docker tag "$ref" "omw-sandbox-stage:${1#sha256:}"
    echo "Staged omw-sandbox:$preset"
    shift
  done
'
echo 'Checking tools and activating sandbox presets'
printf -v command 'bash -s -- %q %q %q %q' "$DEPLOY_PATH" "${digests[@]/#sha256:/omw-sandbox-stage:}"
"${remote[@]}" "$command" < deploy/sandbox/install.sh
