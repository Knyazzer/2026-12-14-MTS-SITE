#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

revision=${1:?Provide the reviewed Git SHA}
[[ $revision =~ ^[0-9a-f]{40}$ ]]
[[ $(id -u) == 0 ]]
source_dir=$(cd -- "$(dirname -- "$0")" && pwd)
base=/srv/mts-card-codex
release="$base/releases/$revision"
unit=/etc/systemd/system/mts-card-codex.service
vhost=/etc/nginx/sites-available/agent-platform
include=/etc/nginx/snippets/mts-card-codex.conf
config=/etc/mts-card-codex
[[ -f $vhost && ! -L $vhost && -x /opt/codex-test/bin/codex ]]
command -v curl
command -v openssl

install -d -m 0755 "$base" "$base/releases" "$release"
install -m 0644 "$source_dir/bridge.py" "$release/bridge.py"
install -m 0644 "$source_dir/mts-card-codex.service" "$release/mts-card-codex.service"
install -m 0644 "$source_dir/nginx-location.conf" "$release/nginx-location.conf"

if ! getent passwd mts-card-codex >/dev/null; then
    useradd --system --user-group --home-dir /var/lib/mts-card-codex --shell /usr/sbin/nologin mts-card-codex
fi
install -d -m 0700 "$config"
if [[ ! -e $config/bridge-key ]]; then
    (set -o noclobber; openssl rand -hex 32 > "$config/bridge-key")
fi
[[ -f $config/bridge-key && ! -L $config/bridge-key ]]
[[ $(stat -c '%U:%a' "$config/bridge-key") == root:600 ]]
grep -qEx '[a-f0-9]{64}' "$config/bridge-key"

nginx -t
backup=$(mktemp -d "$config/rollback.XXXXXXXX")
cp -a -- "$vhost" "$backup/vhost"
[[ ! -e $unit ]] || cp -a -- "$unit" "$backup/unit"
[[ ! -e $include ]] || cp -a -- "$include" "$backup/include"
previous=$(readlink "$base/current" || true)
was_active=$(systemctl is-active mts-card-codex.service 2>/dev/null || true)

restore() {
    local code=$?
    trap - ERR
    set +e
    systemctl stop mts-card-codex.service
    cp -a -- "$backup/vhost" "$vhost"
    if [[ -f $backup/include ]]; then cp -a -- "$backup/include" "$include"; else rm -f -- "$include"; fi
    if [[ -f $backup/unit ]]; then cp -a -- "$backup/unit" "$unit"; else rm -f -- "$unit"; fi
    if [[ -n $previous ]]; then ln -sfnT -- "$previous" "$base/current"; else rm -f -- "$base/current"; fi
    systemctl daemon-reload
    if [[ $was_active == active ]]; then systemctl start mts-card-codex.service; fi
    if nginx -t; then systemctl reload nginx; fi
    exit "$code"
}
trap restore ERR

ln -sfnT -- "$release" "$base/current"
install -m 0644 "$release/mts-card-codex.service" "$unit"
systemctl daemon-reload
systemctl restart mts-card-codex.service
for attempt in {1..20}; do
    if curl --silent --fail --max-time 2 http://127.0.0.1:18972/healthz >/dev/null; then break; fi
    sleep 1
done
curl --silent --fail --max-time 2 http://127.0.0.1:18972/healthz >/dev/null

install -m 0644 "$release/nginx-location.conf" "$include"
python3 - "$vhost" "$include" <<'PY'
import os
from pathlib import Path
import sys
import tempfile

path = Path(sys.argv[1])
original = path.read_text()
anchor = "    client_max_body_size 192k;\n"
line = f"    include {sys.argv[2]};\n"
if original.count(line) == 0:
    if original.count(anchor) != 1:
        raise SystemExit("Cannot identify the Agent Platform TLS vhost")
    current = path.stat()
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
        temp = file.name
        os.fchmod(file.fileno(), current.st_mode & 0o777)
        os.fchown(file.fileno(), current.st_uid, current.st_gid)
        file.write(original.replace(anchor, anchor + line, 1))
    os.replace(temp, path)
elif original.count(line) != 1:
    raise SystemExit("Duplicate MTS location")
PY
nginx -t
systemctl reload nginx
tls_origin=agent-api.knzteam.ru:443:127.0.0.1
tls_health=https://agent-api.knzteam.ru/mts-card-codex/healthz
tls_status=000
for attempt in {1..10}; do
    tls_status=$(curl --noproxy '*' -s -m 5 -o /dev/null -w '%{http_code}' --resolve "$tls_origin" "$tls_health") || tls_status=000
    if [[ $tls_status == 200 ]]; then break; fi
    sleep 1
done
printf 'MTS Codex TLS health HTTP %s\n' "$tls_status"
[[ $tls_status == 200 ]]
systemctl enable mts-card-codex.service
trap - ERR
printf 'MTS Codex bridge ready at %s\n' "$revision"
