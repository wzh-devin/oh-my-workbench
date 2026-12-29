#!/bin/sh
set -eu

curl --fail --silent --show-error --max-time 3 http://127.0.0.1:8080/api/auth/status >/dev/null
curl --fail --silent --show-error --max-time 3 http://127.0.0.1:8080/api/health >/dev/null
curl --fail --silent --show-error --max-time 3 http://127.0.0.1:13039/health >/dev/null
curl --fail --silent --show-error --max-time 3 http://127.0.0.1:13039/thumbnail/health >/dev/null

/usr/local/bin/flowly-api agent-runtime-check

if [ -n "${WORKSPACE_STORAGE_URL:-}" ]; then
  printf 'header = "Authorization: Bearer %s"\n' "${WORKSPACE_STORAGE_TOKEN:?}" |
    curl --config - --fail --silent --show-error --max-time 2 "$WORKSPACE_STORAGE_URL/healthz" >/dev/null
fi
if [ -n "${DEPLOYER_SOCKET:-}" ]; then
  curl --fail --silent --show-error --max-time 2 --unix-socket "$DEPLOYER_SOCKET" http://deployer/healthz >/dev/null
fi
