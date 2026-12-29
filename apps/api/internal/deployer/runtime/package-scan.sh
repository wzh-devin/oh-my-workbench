# Emit only package coordinates. Never send environment variables or package manager logs to the browser.
set -eu
for root in /opt/omw/shared "$HOME/.local/share/mise"; do
  scope=workspace
  if [ "$root" = /opt/omw/shared ]; then scope=shared; fi
  for dir in "$root"/installs/*/*; do
    [ -d "$dir" ] && [ ! -L "$dir" ] || continue
    parent=${dir%/*}
    [ -d "$dir/bin" ] || [ -x "$dir/${parent##*/}" ] || continue
    active=inactive
    if [ "$dir" -ef "$root/active/${parent##*/}" ]; then active=active; fi
    layout=root
    if [ -d "$dir/bin" ]; then layout=bin; fi
    printf 'mise\t%s\t%s\t%s\t%s\t%s\n' "${parent##*/}" "${dir##*/}" "$scope" "$active" "$layout"
  done
done
if [ "$SANDBOX_SCOPE" = shared ]; then exit 0; fi

# Probe base commands independently of the active mise version.
(
  export PATH="$SANDBOX_BASE_PATH"
  set -- node python3 javac mvn pnpm yarn go rustc git npm bun deno
  if [ "$SANDBOX_SCOPE" = image ]; then
    set -- "$@" mise bash curl pip3 rg pandoc qpdf tesseract libreoffice
  fi
  for tool do
    command -v "$tool" >/dev/null || continue
    name=$tool
    case "$tool" in
      javac) name=java; value=$(javac -version 2>&1) || continue ;;
      python3) name=python; value=$(python3 --version) || continue ;;
      go) value=$(go version) || continue ;;
      *) value=$("$tool" --version) || continue ;;
    esac
    ver=$(printf '%s\n' "$value" | head -n1 | sed -n 's/^[^0-9]*\([0-9][0-9._+-]*\).*/\1/p')
    if [ -n "$ver" ]; then printf 'mise\t%s\t%s\timage\n' "$name" "$ver"; fi
  done
)
if command -v node >/dev/null; then
  node - <<'JS'
const fs=require('node:fs')
const path=require('node:path')
/** Read manifests without importing any package code. */
function list(dir,scope,scoped=false){
  if (!fs.existsSync(dir)) return
  for(const item of fs.readdirSync(dir)){
    if(item.startsWith('.'))continue
    const base=path.join(dir,item)
    if(!scoped&&item.startsWith('@')){list(base,scope,true);continue}
    const file=path.join(base,'package.json')
    if (!fs.existsSync(file)) continue
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > 1024 * 1024) continue
    let manifest
    try {
      manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (error) {
      if (error instanceof SyntaxError) continue
      throw error
    }
    if (!manifest || (scope === 'image' && item === 'npm')) continue
    const { name, version } = manifest
    if (typeof name === 'string' && typeof version === 'string' && !/[\t\r\n]/.test(name+version)) console.log(['npm',name,version,scope].join('\t'))
  }
}
list('node_modules','project')
list('/usr/local/lib/node_modules','image')
JS
fi
if command -v python3 >/dev/null; then
  "${SANDBOX_BASE_PYTHON:-python3}" -I -S - <<'PY'
from importlib.metadata import distributions
from pathlib import Path
# Image packages are recorded separately even when a project venv shadows them.
for root,scope in [(Path('.venv'),'project'),(Path.home()/'.local','workspace'),(Path('/usr/local'),'image'),(Path('/usr'),'image')]:
    for directory in root.glob('lib/python*/*-packages'):
        for dist in distributions(path=[str(directory)]):
            if dist.name and dist.version:
                print('pip',dist.name,dist.version,scope,sep='\t')
PY
fi

# Debian release strings include epochs and revisions. Keep them intact for exact reuse.
if command -v dpkg-query >/dev/null; then
  dpkg-query -W -f='${db:Status-Status}\t${Package}\t${Version}\n' |
    awk -F '\t' '$1=="installed" {print "apt\t" $2 "\t" $3 "\timage"}'
  root="$HOME/.local/share/omw-apt"
  for dir in "$root"/installs/*/*; do
    [ -d "$dir" ] && [ ! -L "$dir" ] || continue
    parent=${dir%/*}
    active=inactive
    if [ "$dir" -ef "$root/active/${parent##*/}" ]; then active=active; fi
    printf 'apt\t%s\t%s\tworkspace\t%s\troot\n' "${parent##*/}" "${dir##*/}" "$active"
  done
fi

# Alpine's local package database is readable without fetching repository indexes.
if [ "$SANDBOX_SCOPE" = image ] && [ -r /lib/apk/db/installed ]; then
  awk '/^P:/ {name=substr($0,3)} /^V:/ && name {print "apk\t" name "\t" substr($0,3) "\timage"; name=""}' /lib/apk/db/installed
fi
