#!/bin/bash
# Connect the ephemeral Actions runner to the private deployment network.
set -euo pipefail
: "${NB_SETUP_KEY:?Missing NETBIRD_SETUP_KEY in the deployment environment}"
: "${DEPLOY_HOST:?Missing DEPLOY_HOST in the deployment environment}"
[[ "$DEPLOY_PORT" =~ ^[0-9]{1,5}$ ]] &&
  ((10#$DEPLOY_PORT >= 1 && 10#$DEPLOY_PORT <= 65535)) || {
    echo 'DEPLOY_PORT must be between 1 and 65535' >&2
    exit 1
  }

umask 077
printf '%s\n' "$NB_SETUP_KEY" > "$RUNNER_TEMP/netbird.key"

# netbird_diagnostics reports enrollment failures without exposing the setup key.
netbird_diagnostics() {
  echo '::group::NetBird startup diagnostics'
  {
    timeout 10 docker inspect --format \
      'status={{.State.Status}} exit_code={{.State.ExitCode}} oom_killed={{.State.OOMKilled}} error={{.State.Error}}' netbird-ci || true
    timeout 10 docker logs --tail 100 netbird-ci || true
    timeout 10 docker exec netbird-ci netbird status -d || true
  } 2>&1 | python3 -c '
import os, sys
output = sys.stdin.read()
key = os.environ.get("NB_SETUP_KEY", "").strip()
sys.stdout.write(output.replace(key, "***") if key else output)
' || true
  echo '::endgroup::'
}
trap 'result=$?; if ((result != 0)); then netbird_diagnostics; fi; exit "$result"' EXIT

docker run -d \
  --name netbird-ci \
  --hostname "gha-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}" \
  --network host \
  --cap-add NET_ADMIN \
  --cap-add SYS_ADMIN \
  --cap-add SYS_RESOURCE \
  --device /dev/net/tun \
  -v "$RUNNER_TEMP/netbird.key:/run/secrets/setup_key:ro" \
  -e NB_MANAGEMENT_URL=https://netbird.devin.wang \
  -e NB_SETUP_KEY_FILE=/run/secrets/setup_key \
  -e NB_LOG_FILE=console \
  netbirdio/netbird:0.80.0

for ((attempt=0; attempt<30; attempt++)); do
  if [[ "$(docker inspect --format '{{.State.Running}}' netbird-ci)" != true ]]; then
    echo 'NetBird container exited before SSH became reachable' >&2
    exit 1
  fi
  echo "Waiting for private SSH: attempt $((attempt + 1))/30"
  if timeout 3 bash -c 'exec 3<>"/dev/tcp/$1/$2"' _ "$DEPLOY_HOST" "$DEPLOY_PORT" 2>/dev/null; then
    echo 'Private SSH port is reachable'
    exit 0
  fi
  sleep 2
done

echo 'Cannot reach SSH; check NetBird registration, peer approval and the TCP port policy' >&2
exit 1
