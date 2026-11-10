#!/usr/bin/env bash
set -euo pipefail

# Run through SSH stdin; fixed paths and validated tags avoid shell injection.
owner="${1:?GHCR owner required}"
tag="${2:?Commit SHA required}"
[[ "$owner" =~ ^[a-z0-9][a-z0-9-]*$ ]] || exit 1
[[ "$tag" =~ ^[a-f0-9]{40}$ ]] || exit 1
cd /opt/digital-archive
test -f .env
export FRONTEND_IMAGE="ghcr.io/$owner/digital-archive-frontend:$tag"
export BACKEND_IMAGE="ghcr.io/$owner/digital-archive-backend:$tag"
export WORKER_IMAGE="ghcr.io/$owner/digital-archive-worker:$tag"

# Take a verified backup before invoking this script. The worker is part of the
# normal stack, so the same release updates all three application images.
docker compose pull
docker compose up -d --wait db
# Keep Compose from consuming the remaining release script sent over SSH stdin.
docker compose run --rm --no-deps api alembic upgrade head </dev/null
docker compose up -d --wait

# Keep future Compose runs on this release, including host backup restarts.
# Replace only the three image entries and preserve every other private setting.
next_env="$(mktemp .env.release.XXXXXX)"
trap 'rm -f "$next_env"' EXIT
awk -v frontend="$FRONTEND_IMAGE" -v backend="$BACKEND_IMAGE" -v worker="$WORKER_IMAGE" '
  /^FRONTEND_IMAGE=/ { print "FRONTEND_IMAGE=" frontend; seen_frontend=1; next }
  /^BACKEND_IMAGE=/ { print "BACKEND_IMAGE=" backend; seen_backend=1; next }
  /^WORKER_IMAGE=/ { print "WORKER_IMAGE=" worker; seen_worker=1; next }
  { print }
  END {
    if (!seen_frontend) print "FRONTEND_IMAGE=" frontend
    if (!seen_backend) print "BACKEND_IMAGE=" backend
    if (!seen_worker) print "WORKER_IMAGE=" worker
  }
' .env > "$next_env"
chmod 600 "$next_env"
mv -f "$next_env" .env
trap - EXIT
