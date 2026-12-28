#!/bin/sh
# Private listeners have no route until a deployment grants its exact source and destination.
set -eu
set -- traefik --api=true --api.dashboard=false --global.sendanonymoususage=false \
  --global.checknewversion=false --providers.file.directory=/routes \
  --providers.file.watch=true --providers.providersthrottleduration=200ms \
  --entrypoints.apps.address=:19091 --entrypoints.internal.address=:19093 \
  --entrypoints.calls.address=:11992
# Standard ports preserve ordinary host:port clients. Slots support custom ports and repeated services.
ports="80 443 993 1080 5432 6379 8080 9000 13039"
slot=21000
while [ "$slot" -lt 21050 ]; do
  ports="$ports $slot"
  slot=$((slot + 1))
done
for extra in ${SUB_APP_TCP_PORTS:-}; do
  case " $ports " in
    *" $extra "*) ;;
    *) ports="$ports $extra" ;;
  esac
done
for port in $ports; do
  case "$port" in
    ''|0*|*[!0-9]*|19091|19093|11992) echo "Invalid TCP entry point" >&2; exit 1 ;;
  esac
  [ "$port" -le 65535 ] || exit 1
  set -- "$@" "--entrypoints.out-$port.address=:$port"
done
exec "$@"
