#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

revision=${1:-}
if [[ $# != 1 || ! $revision =~ ^[0-9a-f]{40}$ ]]; then
    echo 'Expected the approved master commit SHA.' >&2
    exit 2
fi

root=/srv/mts-site
repository=https://github.com/Megapolis-Media/2026-12-14-MTS-SITE.git
source_repo=$root/source.git
image=mts-site:$revision
release=$root/releases/$revision
previous=
switch_started=false

compose() {
    local runtime_image=$1
    shift
    MTS_IMAGE=$runtime_image docker compose --env-file "$root/deploy.env" \
        --project-directory "$root" -f "$root/compose.yaml" "$@"
}

finish() {
    local status=$?
    trap - EXIT
    if (( status != 0 )) && [[ $switch_started == true ]]; then
        if [[ -n $previous ]]; then
            compose "$previous" up -d --wait --wait-timeout 90 \
                || echo 'Rollback needs administrator attention; data and backup were retained.' >&2
        else
            compose "$image" stop web || true
        fi
    fi
    exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

exec 9>"$root/.deploy.lock"
flock -w 60 9
git --git-dir="$source_repo" fetch --no-tags --depth=1 "$repository" refs/heads/master
[[ $(git --git-dir="$source_repo" rev-parse FETCH_HEAD) == "$revision" ]] \
    || { echo 'Requested revision is not the current master.' >&2; exit 1; }
git --git-dir="$source_repo" cat-file -e "$revision:Dockerfile" \
    || { echo 'Add the application Dockerfile before the first deployment.' >&2; exit 1; }

if [[ ! -d $release ]]; then
    staging=$(mktemp -d "$root/releases/.build-$revision-XXXXXX")
    git --git-dir="$source_repo" archive "$revision" | tar -x -C "$staging"
    mv -T -- "$staging" "$release"
fi
docker build --label "org.opencontainers.image.revision=$revision" --tag "$image" "$release"
[[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "$revision" ]]
user=$(docker image inspect --format '{{.Config.User}}' "$image")
[[ -n $user && ${user%%:*} != root && ${user%%:*} != 0 ]] \
    || { echo 'The application image must declare a non-root USER.' >&2; exit 1; }
health=$(docker image inspect --format '{{json .Config.Healthcheck.Test}}' "$image")
[[ $health != null && $health != '["NONE"]' && $health != '[]' ]] \
    || { echo 'The application Dockerfile must define HEALTHCHECK.' >&2; exit 1; }
[[ $(git ls-remote "$repository" refs/heads/master | cut -f1) == "$revision" ]] \
    || { echo 'Master changed during the build; deploy its latest revision.' >&2; exit 1; }

previous=$(docker container inspect --format '{{.Config.Image}}' mts-site-web-1 2>/dev/null || true)
[[ -z $previous || $previous =~ ^mts-site:[0-9a-f]{40}$ ]] \
    || { echo 'Unexpected existing MTS container image.' >&2; exit 1; }
if [[ -z $previous ]] && docker volume inspect mts-site_site-data >/dev/null 2>&1; then
    echo 'Existing MTS data volume needs administrator review before the first deployment.' >&2
    exit 1
fi

if [[ -n $previous && $previous != "$image" ]]; then
    backup=$(mktemp -d "$root/backups/$(date -u +%Y%m%dT%H%M%SZ)-$revision-XXXXXX")
    cp -p "$root/compose.yaml" "$root/deploy.env" "$root/runtime.env" "$backup/"
    if [[ -f $root/.release ]]; then cp -p "$root/.release" "$backup/"; fi
    switch_started=true
    compose "$previous" stop --timeout 30 web
    volume=$(docker volume inspect mts-site_site-data --format '{{.Mountpoint}}')
    [[ $volume == /var/lib/docker/volumes/mts-site_site-data/_data ]]
    tar -C "$volume" -czf "$backup/data.tar.gz" .
    printf 'Backup: %s\n' "$backup"
fi

switch_started=true
compose "$image" up -d --wait --wait-timeout 90 web
[[ $(docker container inspect --format '{{.State.Health.Status}}' mts-site-web-1) == healthy ]]
marker=$(mktemp "$root/.release.XXXXXX")
printf '%s\n' "$revision" > "$marker"
mv -T -- "$marker" "$root/.release"
switch_started=false
printf 'Released %s\n' "$revision"
