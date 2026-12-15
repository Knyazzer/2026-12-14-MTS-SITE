#!/usr/bin/env bash
# Install as /usr/local/sbin/mts-deploy-runtime from a reviewed copy, never from a release checkout.
# The root-owned poller has already checked the owner's approval and CI for this exact SHA.
set +x
set -Eeuo pipefail
umask 077
revision=${1:-}
if [[ $# != 1 || ! $revision =~ ^[0-9a-f]{40}$ ]]; then
    echo 'Expected the approved master commit SHA.' >&2
    exit 2
fi

export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
readonly root=/srv/mts-production project=mts-prod
readonly repository=https://github.com/Megapolis-Media/2026-12-14-MTS-SITE.git
readonly source_repo=$root/source.git envfile=$root/runtime.env
readonly migrations=design-prototype/editor/runtime/migrations
readonly roles=(api gateway relay worker)
phase=preflight
switching=false
# Compose errors, image build output and driver diagnostics can contain credentials.
exec 3>&2 >/dev/null 2>&1
note() { printf '%s\n' "$1" >&3; }
fail() { note "$1"; exit 1; }

git_repo() {
    timeout -k 5 35 env -i PATH="$PATH" HOME=/root GIT_TERMINAL_PROMPT=0 \
        GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_NO_REPLACE_OBJECTS=1 \
        git -c core.hooksPath=/dev/null --git-dir="$source_repo" "$@"
}
check_master() {
    local head
    head=$(git_repo ls-remote --exit-code "$repository" refs/heads/master) || return 1
    [[ $head == "$revision"$'\t'refs/heads/master ]]
}
compose() {
    local dir=$root/releases/$1/deploy/runtime image=mts-production:$1
    local budget=105
    shift
    case "$1" in
        stop) budget=12 ;;
        config) budget=15 ;;
        up) if [[ ${!#} == router ]]; then budget=30; fi ;;
    esac
    timeout -k 3 "$budget" env -i PATH="$PATH" HOME=/root MTS_IMAGE="$image" MTS_EDITOR_PASSWORD= \
        docker compose -p "$project" --project-directory "$dir" --env-file "$envfile" \
        -f "$dir/compose.yaml" "$@"
}
image_id() {
    local image=mts-production:$1
    [[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "$1" ]] || return 1
    [[ $(docker image inspect --format '{{.Config.User}}' "$image") == node ]] || return 1
    docker image inspect --format '{{.Id}}' "$image"
}
healthy() {
    [[ $(docker inspect --type container --format '{{.State.Health.Status}}' "$project-$1-1") == healthy ]]
}
same_storage() {
    local db_now redis_now
    db_now=$(docker inspect --type container --format '{{.Id}}' "$project-db-1") || return 1
    redis_now=$(docker inspect --type container --format '{{.Id}}' "$project-redis-1") || return 1
    [[ $db_now == "$db" && $redis_now == "$redis" ]] && healthy db && healthy redis
}
# Check the rendered settings against the existing containers without printing or persisting them.
verify_config() {
    compose "$1" config --format json | /usr/bin/python3 -I -c '
import json, subprocess, sys
config = json.load(sys.stdin)
services = config["services"]
def require(ok):
    if not ok:
        raise SystemExit(1)
require(config["name"] == "mts-prod")
for name in ("api", "gateway", "relay", "worker", "db", "redis"):
    env = services[name]["environment"]
    raw = subprocess.check_output(["docker", "inspect", "--type", "container",
                                   "mts-prod-" + name + "-1"], timeout=4)
    current = json.loads(raw)[0]
    require(current["Config"]["Labels"]["com.docker.compose.project"] == "mts-prod")
    actual = dict(item.split("=", 1) for item in current["Config"]["Env"] if "=" in item)
    require(all(actual.get(key) == value for key, value in env.items()))
    if name not in ("db", "redis"):
        require(env["MTS_PUBLIC_ORIGIN"] == "https://radiomts.ru" and env["MTS_ACCOUNTS"] == "email")
        require(env["MTS_ROLE"] == name)
ports = services["router"]["ports"]
require(len(ports) == 1 and ports[0]["host_ip"] == "127.0.0.1")
require(str(ports[0]["published"]) == "18293" and str(ports[0]["target"]) == "8080")
'
}
sql() {
    timeout 15 docker exec "$db" psql -X -w -U postgres -d mts -Atq -v ON_ERROR_STOP=1 \
        -c "BEGIN READ ONLY; $1; COMMIT;"
}
verify_schema() {
    local file checksum expected actual files
    files=$(git_repo ls-tree --name-only "$revision:$migrations") || return 1
    expected=
    while IFS= read -r file; do
        [[ $file =~ ^[0-9]{3}([-_][a-z0-9_-]+)?\.sql$ ]] || return 1
        checksum=$(git_repo cat-file blob "$revision:$migrations/$file" | sed 's/\r$//' | sha256sum) || return 1
        expected+="$file:${checksum%% *}"$'\n'
    done <<< "$files"
    actual=$(sql "SELECT name || ':' || checksum FROM public.schema_migrations ORDER BY name") || return 1
    [[ -n $actual && $actual$'\n' == "$expected" ]] || return 1
    [[ $(sql "SELECT NOT pg_is_in_recovery() AND EXISTS (SELECT FROM public.admin WHERE id=1)
        AND EXISTS (SELECT FROM public.settings WHERE id=1)
        AND EXISTS (SELECT FROM public.runtime_state WHERE id=1)
        AND NOT has_schema_privilege('mts_app','public','CREATE')") == t ]]
}
verify_roles() {
    local role
    same_storage || return 1
    for role in "${roles[@]}"; do
        healthy "$role" || return 1
        [[ $(docker inspect --type container --format '{{.Image}}' "$project-$role-1") == "$1" ]] || return 1
    done
}
check_web() {
    local page
    page=$(curl -q --noproxy '*' -fsS --max-time 3 -w '%{http_code}' -H 'Host: radiomts.ru' "http://127.0.0.1:18293$1") || return 1
    [[ $page == *"$2"*200 ]]
}
wait_web() {
    local attempt
    for attempt in {1..5}; do
        if check_web /healthz '"ok":true' && check_web / 'name="radio-accounts" content="email"'; then
            return 0
        fi
        sleep 2
    done
    return 1
}
activate() {
    local rev=$1 id=$2
    [[ $(image_id "$rev") == "$id" ]] && same_storage || return 1
    # Never invoke migrate, recreate the stateful services, or restore a dump in this path.
    compose "$rev" up -d --wait --wait-timeout 85 --no-build --pull never --no-deps "${roles[@]}" || return 1
    verify_roles "$id" || return 1
    compose "$rev" up -d --wait --wait-timeout 20 --no-build --pull never --no-deps router || return 1
    wait_web && verify_roles "$id"
}
finish() {
    local status=$?
    trap - EXIT INT TERM HUP
    if (( status != 0 )); then
        note "MTS production release failed during $phase."
        # An atomic marker replacement is the commit point, including on a late signal.
        if [[ $switching == true && $(<"$root/.release") != "$revision" ]]; then
            compose "$revision" stop --timeout 5 router || true
            if activate "$previous" "$old_id"; then
                note "Previous application restored at $previous. Current data retained."
            else
                note 'Rollback needs administrator attention. Preserve both releases, volumes and backup.'
            fi
        fi
    fi
    exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

[[ $EUID == 0 ]]
cd /
for dir in "$root" "$source_repo" "$root/releases" "$root/backups"; do
    [[ -d $dir && ! -L $dir && $(stat -c %u "$dir") == 0 ]]
    (( (8#$(stat -c %a "$dir") & 0022) == 0 ))
done
[[ ! -L $root/.deploy.lock ]]
exec 9>"$root/.deploy.lock"
flock -n 9
[[ -f $envfile && ! -L $envfile && $(stat -c %u:%a "$envfile") == 0:600 ]]
[[ -f $root/.release && ! -L $root/.release && $(stat -c %u "$root/.release") == 0 ]] \
    || fail 'Manual installation required before automatic deployment.'
previous=$(<"$root/.release")
[[ $previous =~ ^[0-9a-f]{40}$ ]]
[[ $(git_repo rev-parse --is-bare-repository) == true ]]
old_dir=$root/releases/$previous/deploy/runtime
new_dir=$root/releases/$revision/deploy/runtime
[[ $(realpath -e "$old_dir") == "$old_dir" ]]
for path in "$root/.release" "$old_dir" "$old_dir/compose.yaml" "$old_dir/nginx.conf"; do
    [[ ! -L $path && $(stat -c %u "$path") == 0 ]]
    (( (8#$(stat -c %a "$path") & 0022) == 0 ))
done
db=$(docker inspect --type container --format '{{.Id}}' "$project-db-1")
redis=$(docker inspect --type container --format '{{.Id}}' "$project-redis-1")
[[ $(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$db") == mts-prod_pg ]]
[[ $(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$redis") == mts-prod_cache ]]
old_id=$(image_id "$previous")
verify_roles "$old_id"
verify_config "$previous" || fail 'Runtime or credentials changed. Manual configuration review required.'
wait_web

phase='approved master verification'
if ! git_repo cat-file -e "$previous^{commit}"; then
    git_repo fetch --no-tags --no-recurse-submodules --depth=1 "$repository" "$previous"
fi
git_repo fetch --no-tags --no-recurse-submodules --depth=1 "$repository" refs/heads/master
[[ $(git_repo rev-parse --verify 'FETCH_HEAD^{commit}') == "$revision" ]] \
    || fail 'Requested SHA is no longer the current master.'
if [[ $previous == "$revision" ]]; then note "Already active: $revision"; exit 0; fi

phase='schema and infrastructure verification'
git_repo diff --quiet --no-ext-diff "$previous" "$revision" -- Dockerfile .dockerignore \
    deploy/runtime/compose.yaml deploy/runtime/nginx.conf "$migrations" \
    design-prototype/editor/runtime/migrate.mjs design-prototype/editor/runtime/import.mjs \
    || fail 'Infrastructure or migration changed. Manual migration required.'
verify_schema || fail 'Unexpected or empty database. Manual migration required.'
# Never pass a newly downloaded Compose specification to the host Docker daemon.
for file in compose.yaml nginx.conf; do
    [[ -f $old_dir/$file && ! -L $old_dir/$file ]]
    git_repo cat-file blob "$revision:deploy/runtime/$file" | cmp -s - "$old_dir/$file" \
        || fail 'Deployed configuration differs from master. Manual migration required.'
done
if [[ ! -e $root/releases/$revision ]]; then
    temp=$(mktemp -d "$root/releases/.runtime-XXXXXXXX")
    mkdir -p "$temp/deploy/runtime"
    cp "$old_dir/compose.yaml" "$old_dir/nginx.conf" "$temp/deploy/runtime/"
    mv -T -- "$temp" "$root/releases/$revision"
fi
[[ $(realpath -e "$new_dir") == "$new_dir" ]]
for file in compose.yaml nginx.conf; do
    [[ -f $new_dir/$file && ! -L $new_dir/$file && $(stat -c %u "$new_dir/$file") == 0 ]]
    (( (8#$(stat -c %a "$new_dir/$file") & 0022) == 0 ))
    cmp -s "$old_dir/$file" "$new_dir/$file"
done

phase='isolated image build'
git_repo archive --format=tar "$revision" -- Dockerfile .dockerignore design-prototype \
    | timeout -k 5 360 docker build --label "org.opencontainers.image.revision=$revision" \
        --tag "mts-production:$revision" -
new_id=$(image_id "$revision")
[[ -n $new_id && $new_id != "$old_id" ]]
verify_config "$revision"
check_master

phase='PostgreSQL backup'
backup=$(mktemp -d "$root/backups/$(date -u +%Y%m%dT%H%M%SZ)-$revision-XXXXXXXX")
timeout 120 docker exec "$db" pg_dump -w -U postgres -d mts -Fc > "$backup/mts.dump.partial"
[[ -s $backup/mts.dump.partial ]]
timeout 90 docker exec -i "$db" pg_restore --file=/dev/null < "$backup/mts.dump.partial"
mv -T "$backup/mts.dump.partial" "$backup/mts.dump"
(cd "$backup" && sha256sum mts.dump > SHA256SUMS && sha256sum -c SHA256SUMS)
printf '%s\n' "$previous" > "$backup/.release"
verify_roles "$old_id"
verify_schema || fail 'Database changed. Manual migration required.'
check_master || fail 'Master changed before switch.'
# poll.py allows 960 seconds. Preserve a budget for recovery even on slow builds.
(( SECONDS < 465 )) || fail 'Insufficient time remaining for a safe switch.'

phase='application switch'
switching=true
compose "$previous" stop --timeout 5 router
activate "$revision" "$new_id"
phase='release marker'
marker=$(mktemp "$root/.release.XXXXXXXX")
printf '%s\n' "$revision" > "$marker"
mv -T -- "$marker" "$root/.release"
switching=false
note "Released approved master $revision"
