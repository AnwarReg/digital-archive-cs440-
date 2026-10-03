#!/usr/bin/env bash
set -euo pipefail

# Run through SSH stdin; fixed paths and validated tags avoid shell injection.
owner="${1:?GHCR owner required}"
tag="${2:?Commit SHA required}"
[[ "$owner" =~ ^[a-z0-9][a-z0-9-]*$ ]] || exit 1
[[ "$tag" =~ ^[a-f0-9]{40}$ ]] || exit 1
cd /opt/digital-archive
export FRONTEND_IMAGE="ghcr.io/$owner/digital-archive-frontend:$tag"
export BACKEND_IMAGE="ghcr.io/$owner/digital-archive-backend:$tag"

# Take a verified backup before invoking this script. Migration failures stop release.
docker compose pull
docker compose up -d --wait db
docker compose run --rm --no-deps api alembic upgrade head
docker compose up -d --wait

# Persist successful versions for later manual compose commands, without editing secrets.
printf 'FRONTEND_IMAGE=%s\nBACKEND_IMAGE=%s\n' "$FRONTEND_IMAGE" "$BACKEND_IMAGE" > release.env
