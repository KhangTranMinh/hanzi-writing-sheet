#!/usr/bin/env bash
# Deploy tay web + API lên VPS. Chạy trên Mac. Xem deploy/install.md.
#
#   deploy/deploy.sh               build từ commit hiện tại rồi deploy
#   deploy/deploy.sh <version>     dùng lại bản đã có trên VPS (cả API lẫn site)
#   deploy/deploy.sh --rollback    hoán đổi current <-> previous (cả hai), restart, smoke
#                                  (chạy lại lần nữa = tiến lên bản vừa rollback)
#
# Biến môi trường:
#   ALLOW_DIRTY=1     cho phép build khi working tree có thay đổi (version = <sha>-dirty-<giờ>)
#   DRY_RUN=1         chỉ build + in các lệnh ssh/scp/smoke, không đụng VPS
#   SSH_HOST          alias SSH (mặc định: pokepoke)
#   HANZI_URL         địa chỉ site (mặc định: https://hanzi-khang.duckdns.org)
#   HANZI_AUTH        user:pass của basic auth cho smoke; không có thì script hỏi. KHÔNG lưu vào repo.
set -euo pipefail

HOST=${SSH_HOST:-pokepoke}
URL=${HANZI_URL:-https://hanzi-khang.duckdns.org}
KEEP=5
DRY=${DRY_RUN:-0}

# Script chạy trên VPS bằng root. Đường dẫn gốc ghi đè được bằng biến môi trường (để test với thư mục giả).
# Tham số: $1=version $2=file binary tạm $3=file tar site tạm (rỗng nếu dùng lại bản có sẵn) $4=số bản giữ lại
read -r -d '' REMOTE <<'REMOTE_EOF' || true
set -euo pipefail
version=$1 bin_tmp=$2 web_tmp=$3 keep=$4
opt=${HANZI_OPT:-/opt/hanzi}
site=${HANZI_SITE:-/srv/hanzi/site}
systemctl=${HANZI_SYSTEMCTL:-systemctl}

if [ -n "$bin_tmp" ]; then
  install -d -m 755 "$opt/releases/$version"
  install -m 755 "$bin_tmp" "$opt/releases/$version/hanzi-api"
  rm -f "$bin_tmp"
  rm -rf -- "${site:?}/releases/$version"
  install -d -m 755 "$site/releases/$version"
  tar -xzf "$web_tmp" -C "$site/releases/$version" --no-same-owner --no-same-permissions
  chmod -R u=rwX,go=rX "$site/releases/$version"
  rm -f "$web_tmp"
fi
[ -x "$opt/releases/$version/hanzi-api" ] || { echo "API release $version not found" >&2; exit 1; }
[ -f "$site/releases/$version/index.html" ] || { echo "site release $version not found" >&2; exit 1; }

# point <dir> <target>: current -> target, và previous -> bản current cũ (nếu khác).
point() {
  local dir=$1 target=$2
  if [ -L "$dir/current" ] && [ "$(readlink "$dir/current")" != "$target" ]; then
    ln -sfn "$(readlink "$dir/current")" "$dir/previous"
  fi
  ln -sfn "$target" "$dir/current"
}
point "$opt" "releases/$version"
point "$site" "releases/$version"
"$systemctl" restart hanzi-api

# cleanup: giữ $keep bản mới nhất + bản đang được current/previous tham chiếu
cleanup() {
  local dir=$1 referenced r
  referenced=$(for l in "$dir/current" "$dir/previous"; do
    [ -L "$l" ] && basename "$(readlink "$l")"
  done || true)
  ls -1t "$dir/releases" | tail -n +"$((keep + 1))" | while read -r r; do
    if ! printf '%s\n' "$referenced" | grep -qxF -- "$r"; then
      echo "removing old release $r from $dir"
      rm -rf -- "${dir:?}/releases/$r"
    fi
  done
}
cleanup "$opt"
cleanup "$site"
echo "deployed $version: api current -> $(readlink "$opt/current"), site current -> $(readlink "$site/current")"
REMOTE_EOF

# Rollback trên VPS (root): hoán đổi current <-> previous cho cả API và site rồi restart.
read -r -d '' REMOTE_ROLLBACK <<'REMOTE_EOF' || true
set -euo pipefail
opt=${HANZI_OPT:-/opt/hanzi}
site=${HANZI_SITE:-/srv/hanzi/site}
systemctl=${HANZI_SYSTEMCTL:-systemctl}
for dir in "$opt" "$site"; do
  [ -L "$dir/current" ] && [ -L "$dir/previous" ] || { echo "no previous release in $dir" >&2; exit 1; }
  [ "$(readlink "$dir/current")" != "$(readlink "$dir/previous")" ] || { echo "current == previous in $dir: nothing to roll back" >&2; exit 1; }
  [ -d "$dir/$(readlink "$dir/previous")" ] || { echo "previous release in $dir is missing" >&2; exit 1; }
done
# hoán đổi: không bản nào mất tham chiếu nên cleanup không xoá và có thể đảo lại
for dir in "$opt" "$site"; do
  cur=$(readlink "$dir/current")
  prev=$(readlink "$dir/previous")
  ln -sfn "$prev" "$dir/current"
  ln -sfn "$cur" "$dir/previous"
done
"$systemctl" restart hanzi-api
echo "rolled back: api current -> $(readlink "$opt/current"), site current -> $(readlink "$site/current")"
REMOTE_EOF

# Dùng để test logic: in script remote ra stdout rồi thoát.
case "${1:-}" in
  --print-remote) printf '%s\n' "$REMOTE"; exit 0 ;;
  --print-remote-rollback) printf '%s\n' "$REMOTE_ROLLBACK"; exit 0 ;;
  -h | --help) sed -n '2,15p' "$0"; exit 0 ;;
esac

[ $# -le 1 ] || { echo "usage: $0 [<version> | --rollback]" >&2; exit 2; }

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

# run <cmd...>: chạy thật, hoặc chỉ in khi DRY_RUN=1.
run() {
  if [ "$DRY" = 1 ]; then
    printf '[dry-run]'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

# Chạy script $1 bằng root trên VPS trong MỘT phiên ssh -t (sudo hỏi mật khẩu một lần); còn lại là $1, $2... của script.
remote_root() {
  local script=$1 args="" a
  shift
  for a in "$@"; do args+=" $(printf '%q' "$a")"; done
  if [ "$DRY" = 1 ]; then
    echo "[dry-run] ssh -t $HOST sudo bash -c '<$(printf '%s\n' "$script" | wc -l | tr -d ' ')-line remote script>' _$args"
  else
    ssh -t "$HOST" "sudo bash -c $(printf '%q' "$script") _$args"
  fi
}

# Smoke qua HTTPS với basic auth. Mật khẩu đưa cho curl qua stdin (-K -), không nằm trên dòng lệnh.
smoke() {
  if [ "$DRY" = 1 ]; then
    echo "[dry-run] would smoke-test $URL (needs HANZI_AUTH=user:pass or prompts)"
    return 0
  fi
  local auth=${HANZI_AUTH:-} user pass
  if [ -z "$auth" ]; then
    read -r -p "basic auth user for $URL: " user
    read -r -s -p "password: " pass
    echo
    auth="$user:$pass"
  fi
  local fail=0 got i
  # code <tên> <path> <mong đợi> <có auth 0|1>: thử lại vài lần vì restart mất ~1 s.
  code() {
    local name=$1 path=$2 want=$3 withauth=$4
    got=""
    for ((i = 1; i <= ${SMOKE_TRIES:-15}; i++)); do
      if [ "$withauth" = 1 ]; then
        got=$(printf 'user = "%s"\n' "$auth" | curl -sS -K - -o /dev/null -w '%{http_code}' --max-time 5 "$URL$path" 2>/dev/null || true)
      else
        got=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "$URL$path" 2>/dev/null || true)
      fi
      if [ "$got" = "$want" ]; then echo "ok   $name: $path -> $got"; return 0; fi
      sleep "${SMOKE_SLEEP:-2}"
    done
    echo "FAIL $name: $path -> ${got:-no response} (want $want)" >&2
    fail=1
  }
  code "site needs auth" / 401 0
  code "site" / 200 1
  code "api health" /api/health 200 1
  code "api progress" /api/translation-progress 200 1
  local body
  body=$(printf 'user = "%s"\n' "$auth" | curl -sS -K - --max-time 5 "$URL/api/translation-progress" 2>/dev/null || true)
  case "$body" in
    '{"done":'*) echo "ok   api progress body is JSON" ;;
    *) echo "FAIL api progress body: $body" >&2; fail=1 ;;
  esac
  [ "$fail" -eq 0 ] || return 1
  echo "smoke OK: $URL"
}

cd "$REPO"

if [ "${1:-}" = "--rollback" ]; then
  echo "rolling back (swap current <-> previous)"
  remote_root "$REMOTE_ROLLBACK"
  smoke || { echo "smoke failed after rollback. Logs: ssh $HOST journalctl -u hanzi-api -n 50 --no-pager" >&2; exit 1; }
  exit 0
fi

if [ $# -eq 1 ]; then
  VERSION=$1
  [[ "$VERSION" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "invalid version '$VERSION'" >&2; exit 2; }
  if [ "$DRY" = 1 ]; then
    echo "[dry-run] would check release $VERSION exists on $HOST"
  else
    ssh -o BatchMode=yes "$HOST" "test -x /opt/hanzi/releases/$VERSION/hanzi-api && test -f /srv/hanzi/site/releases/$VERSION/index.html" \
      || { echo "release $VERSION not found on VPS" >&2; exit 1; }
  fi
  BIN_TMP="" WEB_TMP=""
else
  VERSION=$(git rev-parse --short HEAD)
  if [ -n "$(git status --porcelain)" ]; then
    if [ "${ALLOW_DIRTY:-0}" = 1 ]; then
      VERSION="$VERSION-dirty-$(date -u +%Y%m%d%H%M%S)"
      echo "warning: working tree is dirty, version = $VERSION" >&2
    else
      echo "working tree is dirty; commit first, or run with ALLOW_DIRTY=1" >&2
      exit 1
    fi
  fi
  echo "checking web and syncing shared data"
  python3 scripts/web/version.py --check
  python3 scripts/shared_data/publish_shared_data.py
  echo "building $VERSION"
  mkdir -p server/dist
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -C server -trimpath \
    -ldflags "-s -w -X main.version=$VERSION" -o dist/hanzi-api .
  WEB_TAR="server/dist/hanzi-web-$VERSION.tar.gz"
  COPYFILE_DISABLE=1 tar --exclude='.DS_Store' -czf "$WEB_TAR" -C web .
  BIN_TMP="/tmp/hanzi-api-$VERSION"
  WEB_TMP="/tmp/hanzi-web-$VERSION.tar.gz"
  run scp server/dist/hanzi-api "$HOST:$BIN_TMP"
  run scp "$WEB_TAR" "$HOST:$WEB_TMP"
fi

echo "deploying $VERSION"
remote_root "$REMOTE" "$VERSION" "$BIN_TMP" "$WEB_TMP" "$KEEP"
smoke || {
  echo >&2
  echo "smoke failed ($VERSION). Rollback: deploy/deploy.sh --rollback" >&2
  echo "Logs: ssh $HOST journalctl -u hanzi-api -n 50 --no-pager" >&2
  exit 1
}
[ "$DRY" != 1 ] || echo "[dry-run] rollback command: deploy/deploy.sh --rollback"
