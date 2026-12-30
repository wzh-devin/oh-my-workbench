#!/bin/bash
# Activate verified presets on the existing host, preserving its release and Compose overrides.
set -euo pipefail
cd -- "${1:?Deployment path required}"
shift
staged=("$@")
repo=ghcr.io/wzh-devin/omw-sandbox
images=("$repo:workspace" "$repo:latest" "$repo:toolchain")
[[ ${#staged[@]} == ${#images[@]} ]]
for candidate in "${staged[@]}"; do
  [[ "$candidate" =~ ^omw-sandbox-stage:[0-9a-f]{64}$ ]]
done
deployment_env=.env
if [[ ! -f "$deployment_env" && -f .env.local ]]; then
  deployment_env=.env.local
fi
export OMW_HOME_HOST=${OMW_HOME_HOST:-/srv/oh-my-workbench/omw}
export SUB_APP_HOST_ROOT=${SUB_APP_HOST_ROOT:-/srv/oh-my-workbench/sub-apps}
compose=(docker compose --env-file "$deployment_env" --env-file .env.agent -f compose.yaml)
if [[ -f compose.override.yaml ]]; then
  compose+=(-f compose.override.yaml)
fi
app=$("${compose[@]}" ps -q app)
worker=$("${compose[@]}" ps -q deployer)
[[ -n "$app" && -n "$worker" ]]
work=$(mktemp -d .sandbox-install.XXXXXXXX)
cp -p compose.yaml "$work/original"
previous=()
changed=0
# finish restores the previous tags and worker configuration if activation or verification fails.
finish() {
  status=$?
  trap - EXIT
  set +e
  restored=true
  if ((status != 0 && changed)); then
    echo 'Restoring previous sandbox presets' >&2
    for i in "${!images[@]}"; do
      if [[ -n "${previous[i]}" ]]; then
        docker tag "${previous[i]}" "${images[i]}" || restored=false
      else
        docker image rm "${images[i]}" >/dev/null
      fi
    done
    cp -p "$work/original" compose.yaml &&
      "${compose[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 90 deployer ||
      restored=false
  fi
  docker image rm "${staged[@]}" >/dev/null || echo 'Could not remove staging tags' >&2
  if [[ "$restored" == true ]]; then
    rm -rf -- "$work"
  else
    echo "Recovery incomplete. Previous Compose file and image IDs retained in $work" >&2
  fi
  exit "$status"
}
trap finish EXIT
for i in "${!images[@]}"; do
  previous+=("$(docker image ls --no-trunc --quiet "${images[i]}")")
  docker run --rm --pull never --network none --read-only --user 1000:1000 --cap-drop ALL \
    --entrypoint /bin/sh "${staged[i]}" -ec '
      for tool in sleep tar mise; do command -v "$tool"; done
      case "$1" in
        workspace) command -v libreoffice && command -v tesseract ;;
        latest) test -x /opt/omw/build-bin/node ;;
        toolchain) command -v go && command -v node && command -v javac ;;
      esac' sh "${images[i]##*:}"
done

# Migrate only the release-bound presets in the existing rendered Compose file.
# Never upload a newer workbench service definition during a sandbox-only deployment.
sed -E 's|ghcr\.io/wzh-devin/oh-my-workbench:v[0-9]+\.[0-9]+\.[0-9]+-sandbox-workspace"$|ghcr.io/wzh-devin/omw-sandbox:workspace"|;
        s|ghcr\.io/wzh-devin/oh-my-workbench:v[0-9]+\.[0-9]+\.[0-9]+-sandbox-toolchain$|ghcr.io/wzh-devin/omw-sandbox:toolchain|;
        s|ghcr\.io/wzh-devin/oh-my-workbench:v[0-9]+\.[0-9]+\.[0-9]+-sandbox$|ghcr.io/wzh-devin/omw-sandbox:latest|' "$work/original" > "$work/next"
printf '%s\n' "${previous[@]}" > "$work/ids"
changed=1
for i in "${!images[@]}"; do
  docker tag "${staged[i]}" "${images[i]}"
done
if ! cmp -s "$work/next" "$work/original"; then
  cp -p compose.yaml "$work/replacement"
  cat "$work/next" > "$work/replacement"
  mv "$work/replacement" compose.yaml
  "${compose[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 90 deployer
fi
worker=$("${compose[@]}" ps -q deployer)
[[ $(docker inspect --format '{{.State.Health.Status}}' "$worker") == healthy ]]
envs=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$worker")
grep -Fxq "SANDBOX_IMAGE=${images[0]}" <<< "$envs"
grep -Fxq "SANDBOX_PRESET_IMAGES=${images[1]} ${images[2]}" <<< "$envs"
[[ $("${compose[@]}" ps -q app) == "$app" ]]
docker exec "$app" /usr/local/bin/flowly-healthcheck
for i in "${!images[@]}"; do
  id=$(docker image inspect --format '{{.Id}}' "${images[i]}")
  [[ "$id" == "$(docker image inspect --format '{{.Id}}' "${staged[i]}")" ]]
  printf 'Installed %s (%s)\n' "${images[i]}" "$id"
done
