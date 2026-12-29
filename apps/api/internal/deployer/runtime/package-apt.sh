# Resolve against the image's dpkg database, but only unpack into this workspace.
set -eu
export LC_ALL=C PATH="$SANDBOX_BASE_PATH"
command -v apt-get >/dev/null && command -v dpkg-deb >/dev/null || exit 20
[ "$HOME" = /home/sandbox ] && [ -w "$HOME" ] || exit 24
cd "$HOME"
name=$SANDBOX_NAME
root="$HOME/.local/share/omw-apt"
active="$root/active/$name"
if [ "$SANDBOX_ACTION" != versions ]; then
  version=$SANDBOX_VERSION
  target="$root/installs/$name/$version"
  if [ "$SANDBOX_ACTION" = remove ]; then
    if [ "$target" -ef "$active" ]; then unlink "$active"; fi
    rm -rf -- "$target"
    exit 0
  fi
  if [ "$SANDBOX_ACTION" = activate ]; then
    [ -d "$target" ] || exit 21
    ln -sfn "$target" "$active"
    exit 0
  fi
fi

cache="$HOME/.cache/omw-apt"
mkdir -p "$cache/lists/partial"
# The deployer serializes writers. APT never takes dpkg's system lock or runs maintainer scripts.
set -- -o Debug::NoLocking=true -o Dir::State::lists="$cache/lists" -o Dir::Cache="$cache" \
  -o Acquire::Languages=none -o Acquire::Retries=2 -o APT::Update::Error-Mode=any
if [ -z "$(find "$cache" -maxdepth 1 -name last-update -mmin -60 -print)" ]; then
  apt-get "$@" update -qq >&2
  touch "$cache/last-update"
fi
releases=$(apt-cache "$@" madison "$name")
if [ "$SANDBOX_ACTION" = versions ]; then
  printf '%s\n' "$releases" | awk -v name="$name" '$1 == name {print $3}'
  exit 0
fi
# Use the release that owns this version. Older binaries can require a matching library
# revision even when a security update is APT's default candidate.
suite=$(printf '%s\n' "$releases" | awk -v name="$name" -v version="$version" '
  $1 == name && $3 == version {split($6, fields, "/"); print fields[1]; exit}')
[ -n "$suite" ] || exit 25
mkdir -p "$root/installs/$name" "$root/active"
stage=$(mktemp -d "$root/.download.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage/archives/partial" "$stage/data"
apt-get "$@" -t "$suite" -o Dir::Cache::archives="$stage/archives" --no-install-recommends --no-remove \
  --download-only -y install "$name=$version" >&2
matched=false
for file in "$stage"/archives/*.deb; do
  [ -f "$file" ] || exit 21
  if [ "$(dpkg-deb -f "$file" Package)" = "$name" ] && [ "$(dpkg-deb -f "$file" Version)" = "$version" ]; then
    matched=true
  fi
  dpkg-deb -x "$file" "$stage/data"
done
[ "$matched" = true ] || exit 21
# Publish a complete package and its dependency tree together, never a partial download.
mv -T "$stage/data" "$target"
ln -sfn "$target" "$active"
