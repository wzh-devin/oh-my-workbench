set -eu
name=$SANDBOX_NAME
version=$SANDBOX_VERSION
case "$SANDBOX_MANAGER" in
  mise)
    command -v mise >/dev/null || exit 20
    # Do not let project configuration select backends during a managed install.
    cd /tmp
    export MISE_DATA_DIR="$HOME/.local/share/mise"
    if [ "$SANDBOX_SCOPE" = shared ]; then
      export MISE_DATA_DIR=/opt/omw/shared
      [ -w "$MISE_DATA_DIR" ] || exit 24
    else
      [ "$HOME" = /home/sandbox ] && [ -w "$HOME" ] || exit 24
    fi
    active="$MISE_DATA_DIR/active/$name"
    if [ "$SANDBOX_ACTION" = remove ]; then
      target=$(readlink "$active" || true)
      mise --yes uninstall "$name@$version"
      if [ "$target" = "$MISE_DATA_DIR/installs/$name/$version" ]; then rm -f "$active"; fi
    else
      if [ "$SANDBOX_ACTION" = activate ]; then
        target="$MISE_DATA_DIR/installs/$name/$version"
      else
        mise --yes install "$name@$version" >&2
        target=$(mise where "$name@$version")
        case "$target" in
          "$MISE_DATA_DIR/installs/$name/$version"|"$MISE_DATA_DIR/installs/java/$version+"*) ;;
          *) exit 23 ;;
        esac
        printf '%s\n' "${target##*/}"
      fi
      [ -d "$target/bin" ] || [ -x "$target/$name" ] || exit 21
      mkdir -p "$MISE_DATA_DIR/active"
      ln -sfn "$target" "$active"
    fi ;;
  npm)
    command -v node >/dev/null && command -v npm >/dev/null || exit 20
    if [ "$SANDBOX_ACTION" = remove ]; then
      npm uninstall --prefix "$PWD" --no-audit --no-fund --ignore-scripts "$name"
    else
      npm install --prefix "$PWD" --save-exact --no-audit --no-fund --ignore-scripts "$name@$version"
    fi ;;
  pip)
    command -v python3 >/dev/null || exit 20
    if [ ! -x .venv/bin/python ]; then
      [ ! -e .venv ] || exit 22
      if python3 -I -c 'import ensurepip' 2>/dev/null; then
        python3 -I -m venv .venv
      else
        python3 -I -m venv --without-pip .venv
      fi
    fi
    # Prefer the target interpreter's pip. Debian's minimal Python omits ensurepip.
    if .venv/bin/python -I -c 'import pip' 2>/dev/null; then
      set -- .venv/bin/python -I -m pip
    else
      [ -n "$SANDBOX_BASE_PYTHON" ] || exit 20
      set -- "$SANDBOX_BASE_PYTHON" -I -m pip --python .venv/bin/python
    fi
    if [ "$SANDBOX_ACTION" = remove ]; then
      "$@" uninstall -y "$name"
    else
      "$@" install --disable-pip-version-check "$name==$version"
    fi ;;
esac
