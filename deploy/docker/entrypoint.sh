#!/bin/bash
set -euo pipefail

mkdir -p "$HOME"
pids=()

# Any child failure stops the container; Docker owns restart and Tini reaps descendants.
stop() {
  trap - TERM INT
  if ((${#pids[@]})); then
    kill -TERM "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
}
trap 'stop; exit 0' TERM INT

/usr/local/bin/flowly-api &
pids+=("$!")
unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET

# Runtime and converters receive their own inputs through the API, without deployment credentials.
worker_env=(env -u DATABASE_URL -u REDIS_ADDR -u REDIS_PASSWORD -u COOKIE_SECURE -u WORKER_ID -u WORKSPACE_STORAGE_TOKEN)
"${worker_env[@]}" /usr/local/bin/node --experimental-strip-types /app/agent/apps/agent-runtime/src/main.ts &
pids+=("$!")

nice -n 10 "${worker_env[@]}" /usr/bin/gotenberg \
  --api-bind-ip=127.0.0.1 \
  --api-timeout=60s \
  --api-body-limit=55MB \
  --api-disable-download-from=true \
  --webhook-disable=true \
  --chromium-disable-routes=true \
  --libreoffice-deny-list='.*' \
  --libreoffice-max-queue-size=4 &
pids+=("$!")

nice -n 10 "${worker_env[@]}" /usr/local/bin/asset-renderer --listen=127.0.0.1:13040 &
pids+=("$!")

# Only a validated DNS suffix may enter the generated server_name directive.
domain=${SUB_APP_DOMAIN:-omw-apps.invalid}
[[ "$domain" =~ ^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*(:[0-9]+)?$ ]] || { echo 'Invalid SUB_APP_DOMAIN' >&2; exit 1; }
sed "s/omw-apps[.]invalid/${domain%%:*}/" /etc/flowly/nginx.conf > /tmp/omw-nginx.conf
/usr/sbin/nginx -c /tmp/omw-nginx.conf -g 'daemon off;' &
pids+=("$!")

status=0
wait -n "${pids[@]}" || status=$?
stop
((status != 0)) || status=1
exit "$status"
