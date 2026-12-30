#!/bin/bash
# Resolve only the four pins carried by this workbench image. Older releases have no label.
load_system_images() {
  local release=$1 mode=$2 platform=$3 pins i app digest source alias
  local -a entries apps=(assets mail notes todos)
  system_images=()
  pins=$(docker image inspect --format '{{index .Config.Labels "org.omw.system-apps"}}' "$release")
  [[ -n "$pins" ]] || return 0
  read -ra entries <<< "$pins"
  [[ ${#entries[@]} == ${#apps[@]} ]] || { echo "Incomplete system image pins" >&2; return 1; }
  for i in "${!apps[@]}"; do
    app=${apps[i]}
    [[ ${entries[i]} =~ ^${app}=(sha256:[0-9a-f]{64})$ ]] || { echo "Invalid pin for $app" >&2; return 1; }
    digest=${BASH_REMATCH[1]}
    source="${release%:*}@$digest"
    if [[ "$mode" != ssh ]]; then
      docker pull --platform "$platform" "$source"
    fi
    if [[ "$mode" == export ]]; then
      # Docker save needs a tag to retain the repository on the receiving engine.
      alias="$release-system-$app"
      docker tag "$source" "$alias"
      system_images+=("$alias")
    else
      # Keep existing node allowlists and retain older releases for rollback.
      alias="omw.local/system/$app"
      docker tag "$source" "$alias:sha256-${digest#sha256:}"
      [[ $(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$alias@$digest") == "$platform" ]] || {
        echo "Missing $platform pin for $app. Check the containerd image store." >&2
        return 1
      }
      system_images+=("$alias@$digest")
    fi
  done
}

# Extract metadata without executing any system app. Only the offline packager can write bundles.
install_system_bundles() {
  local input=$1 ref id container
  mkdir -p "$input"
  for ref in "${system_images[@]}"; do
    id=${ref##*/}
    id=${id%@*}
    mkdir "$input/$id"
    container=$(docker create --pull never --network none "$ref")
    if ! docker cp "$container:/app/omw.json" "$input/$id/omw.json" ||
       ! docker cp "$container:/app/actions.json" "$input/$id/actions.json"; then
      docker rm -v "$container" >/dev/null
      return 1
    fi
    docker rm -v "$container" >/dev/null
  done
  "${compose[@]}" run --rm --no-deps --pull never -T -v "$input:/input:ro" system-import -se -- "${system_images[@]}" <<'IMPORT'
    umask 077
    stage=$(mktemp -d /bundles/.import-XXXXXXXX)
    trap 'rm -rf "$stage"' EXIT
    for ref do
      id=${ref##*/}
      id=${id%@*}
      if [ -f "/bundles/$id.json" ]; then
        cp "/bundles/$id.json" "$stage/$id.json"
      elif [ -f "/bundles/$id.zip" ]; then
        echo "Missing installation identity for $id" >&2
        exit 1
      fi
      app-build -out "$stage" -id "$id" -prebuilt "$ref" "/input/$id"
    done
    # Validate the whole release before replacing any files. Publish each checksum last.
    chgrp 1001 "$stage"/*
    chmod 0640 "$stage"/*
    for file in "$stage"/*.zip; do
      mv "$file" /bundles/
      mv "${file%.zip}.json" /bundles/
    done
IMPORT
}
