#!/usr/bin/env bash
# Restore a snapshot into a new directory and a disposable PostgreSQL container.
set -Eeuo pipefail
umask 077

if (($# != 2)); then
  echo "Usage: $0 SNAPSHOT_ID NEW_EMPTY_DIRECTORY" >&2
  exit 2
fi
snapshot=$1
target=$2
BACKUP_ENV_FILE=${BACKUP_ENV_FILE:-/etc/digital-archive/backup.env}
if [[ ! -f "$BACKUP_ENV_FILE" ]]; then
  echo "Missing private backup settings: $BACKUP_ENV_FILE" >&2
  exit 1
fi
# Export repository settings for restic, but never print the password.
# shellcheck source=/dev/null
set -a
source "$BACKUP_ENV_FILE"
set +a
: "${RESTIC_REPOSITORY:?Set RESTIC_REPOSITORY}"
: "${RESTIC_PASSWORD_FILE:?Set RESTIC_PASSWORD_FILE}"
: "${ARCHIVE_MEDIA_HOST_PATH:?Set ARCHIVE_MEDIA_HOST_PATH}"
BACKUP_STAGING_DIR=${BACKUP_STAGING_DIR:-/var/tmp/digital-archive-backup}

# Only a fresh, explicit directory is allowed; the live media and Compose paths
# must never become a restore target.
if [[ -e "$target" || -L "$target" ]]; then
  echo "Restore target already exists; choose a new directory" >&2
  exit 1
fi
parent=$(realpath -e -- "$(dirname -- "$target")")
target="$parent/$(basename -- "$target")"
media=$(realpath -e -- "$ARCHIVE_MEDIA_HOST_PATH")
stage=$(realpath -m -- "$BACKUP_STAGING_DIR")
compose=$(realpath -e -- "${BACKUP_COMPOSE_DIR:-/opt/digital-archive}")
if [[ "$target" == "$media" || "$target" == "$media/"* || "$target" == "$compose" || "$target" == "$compose/"* || "$target" == / || "$target" == /etc/* ]]; then
  echo "Restore target overlaps the live deployment" >&2
  exit 1
fi
install -d -m 700 -- "$target"
restic restore "$snapshot" --target "$target"

dump="$target/${stage#/}/database.dump"
restored_media="$target/${media#/}"
if [[ ! -s "$dump" || ! -d "$restored_media" ]]; then
  echo "Snapshot lacks the database dump or media directory" >&2
  exit 1
fi
docker run --rm -i --network none postgres:17 pg_restore --list <"$dump" >/dev/null

# Restore the database into a disposable container with no network or host ports.
# The restored media stays in the target directory for inspection.
container="archive-restore-$$"
cleanup() { docker rm -f "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker run -d --name "$container" --network none -e POSTGRES_PASSWORD=staging-only postgres:17 >/dev/null
for attempt in {1..30}; do
  if docker exec "$container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$container" pg_isready -U postgres >/dev/null
docker exec "$container" createdb -U postgres archive_restore
docker exec -i "$container" pg_restore -U postgres -d archive_restore --no-owner --no-privileges --exit-on-error <"$dump"
docker exec "$container" psql -U postgres -d archive_restore -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'" | awk '{print "Restored public tables: " $0}'
for table in documents document_images; do
  exists=$(docker exec "$container" psql -U postgres -d archive_restore -Atc "SELECT to_regclass('public.$table') IS NOT NULL")
  if [[ "$exists" == t ]]; then
    count=$(docker exec "$container" psql -U postgres -d archive_restore -Atc "SELECT count(*) FROM $table")
    echo "Restored $table: $count"
  fi
done
echo "Staging restore passed. Media copy: $restored_media"
