#!/usr/bin/env bash
set -euo pipefail

repo=$1
queue=$2
service=danbooru-manager-web
umask 022

cd -P -- "$queue"
if [[ $PWD != "$queue" ]]; then
    printf 'Update queue must be a real directory at %s\n' "$queue" >&2
    exit 1
fi

status() {
    local temporary
    temporary=$(mktemp .status.XXXXXX)
    printf '%s\n' "$1" > "$temporary"
    chmod 644 "$temporary"
    mv -T -- "$temporary" status
}

if [[ ! -f request ]]; then
    [[ -f status ]] || status idle
    exit 0
fi

finish() {
    local result=$?
    if (( result != 0 )); then
        printf 'Manager update failed during %s (exit %s)\n' "$phase" "$result" >&2
        status "failed:$phase"
    fi
    unlink request
}

phase=checkout
trap finish EXIT
trap 'exit 143' TERM
status "$phase"
branch=$(git -C "$repo" branch --show-current)
changes=$(git -C "$repo" status --porcelain)
if [[ $branch != master || -n $changes ]]; then
    printf 'Expected a clean master checkout in %s\n' "$repo" >&2
    exit 1
fi

phase=pull
status "$phase"
git -C "$repo" pull --ff-only origin master
if [[ $(git -C "$repo" rev-parse HEAD) != "$(git -C "$repo" rev-parse FETCH_HEAD)" ]]; then
    printf 'Local master contains unpublished commits\n' >&2
    exit 1
fi

phase=build
status "$phase"
compose=(docker compose --project-directory "$repo" --env-file "$repo/.env" -f "$repo/docker-compose.yml")
"${compose[@]}" build "$service"

phase=restart
status "$phase"
"${compose[@]}" up -d --no-deps --no-build --force-recreate "$service"

phase=health
status "$phase"
for (( attempt=0; attempt<60; attempt++ )); do
    if "${compose[@]}" exec -T "$service" python -c \
        'import os, urllib.request; urllib.request.urlopen("http://127.0.0.1:" + os.environ.get("DANBOORU_WEB_PORT", "8765") + "/", timeout=2).close()' >/dev/null 2>&1; then
        status "done:$(git -C "$repo" rev-parse --short HEAD)"
        exit 0
    fi
    sleep 2
done
exit 1
