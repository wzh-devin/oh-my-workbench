# Query the registry from the target sandbox so offline and mirror settings still apply.
set -eu
case "$SANDBOX_MANAGER" in
  mise)
    command -v mise >/dev/null || exit 20
    cd /tmp
    mise ls-remote "$SANDBOX_NAME" | sort -Vr ;;
  npm)
    command -v node >/dev/null && command -v npm >/dev/null || exit 20
    npm view "$SANDBOX_NAME" versions --json | node -e '
      const versions = JSON.parse(require("fs").readFileSync(0, "utf8"))
      console.log([].concat(versions).reverse().join("\n"))
    ' ;;
  pip)
    python=python3
    if ! python3 -I -c 'import pip' 2>/dev/null; then
      [ -n "$SANDBOX_BASE_PYTHON" ] && "$SANDBOX_BASE_PYTHON" -I -c 'import pip' 2>/dev/null || exit 20
      python=$SANDBOX_BASE_PYTHON
    fi
    "$python" -I -m pip index versions "$SANDBOX_NAME" --disable-pip-version-check |
      sed -n 's/^Available versions: //p' | tr -d ' ' | tr ',' '\n' ;;
esac
