#!/usr/bin/env bash
# Back up one consistent database/media pair to an encrypted off-server repository.
set -Eeuo pipefail
umask 077

BACKUP_ENV_FILE=${BACKUP_ENV_FILE:-/etc/digital-archive/backup.env}
if [[ ! -f "$BACKUP_ENV_FILE" ]]; then
  echo "Missing private backup settings: $BACKUP_ENV_FILE" >&2
  exit 1
fi
# The root-owned settings file supplies repository credentials without putting
# secrets in the script, Compose file, or command line.
# shellcheck source=/dev/null
set -a
source "$BACKUP_ENV_FILE"
set +a

: "${RESTIC_REPOSITORY:?Set an off-server RESTIC_REPOSITORY}"
: "${RESTIC_PASSWORD_FILE:?Set RESTIC_PASSWORD_FILE}"
: "${ARCHIVE_MEDIA_HOST_PATH:?Set ARCHIVE_MEDIA_HOST_PATH}"
BACKUP_COMPOSE_DIR=${BACKUP_COMPOSE_DIR:-/opt/digital-archive}
BACKUP_STAGING_DIR=${BACKUP_STAGING_DIR:-/var/tmp/digital-archive-backup}
BACKUP_KEEP_DAILY=${BACKUP_KEEP_DAILY:-7}
BACKUP_KEEP_WEEKLY=${BACKUP_KEEP_WEEKLY:-4}
BACKUP_KEEP_MONTHLY=${BACKUP_KEEP_MONTHLY:-6}
BACKUP_WORKER_WAIT_SECONDS=${BACKUP_WORKER_WAIT_SECONDS:-1800}

for setting in BACKUP_KEEP_DAILY BACKUP_KEEP_WEEKLY BACKUP_KEEP_MONTHLY BACKUP_WORKER_WAIT_SECONDS; do
  if [[ ! "${!setting}" =~ ^[1-9][0-9]*$ ]]; then
    echo "$setting must be a positive integer" >&2
    exit 1
  fi
done
case "$RESTIC_REPOSITORY" in
  s3:*|sftp:*|b2:*|azure:*|gs:*|rest:*|rclone:*|swift:*) ;;
  *)
    if [[ ${BACKUP_ALLOW_LOCAL_REPOSITORY:-0} != 1 ]]; then
      echo "Repository must be off-server; local repositories are for isolated restore tests only" >&2
      exit 1
    fi
    ;;
esac
if [[ ${BACKUP_ALLOW_LOCAL_REPOSITORY:-0} != 1 && "$RESTIC_REPOSITORY" =~ (localhost|127\.0\.0\.1|\[::1\]) ]]; then
  echo "Repository must not point back to this server" >&2
  exit 1
fi
if [[ ! -r "$RESTIC_PASSWORD_FILE" || ! -f "$BACKUP_COMPOSE_DIR/compose.yml" ]]; then
  echo "Password file or Compose project is missing" >&2
  exit 1
fi

# A fixed staging path makes the database dump easy to locate in a snapshot.
# Refuse overlapping paths so cleanup cannot touch archive media.
if [[ -L "$BACKUP_STAGING_DIR" ]]; then
  echo "Backup staging path must not be a symlink" >&2
  exit 1
fi
media=$(realpath -e -- "$ARCHIVE_MEDIA_HOST_PATH")
stage=$(realpath -m -- "$BACKUP_STAGING_DIR")
if [[ ! -d "$media" || "$stage" == "$media" || "$stage" == "$media/"* || "$media" == "$stage/"* || -L "$stage" ]]; then
  echo "Backup staging and media paths must be separate real directories" >&2
  exit 1
fi
install -d -m 700 -- "$stage"
dump="$stage/database.dump"
if [[ -e "$dump" || -L "$dump" ]]; then
  echo "Stale database dump exists at $dump; inspect it before retrying" >&2
  exit 1
fi

# A failed backup must restart whichever writers were running before it began.
cd -- "$BACKUP_COMPOSE_DIR"
exec 9>"$stage/backup.lock"
if ! flock -n 9; then
  echo "Another archive backup is already running" >&2
  exit 1
fi
writers=()
worker_paused=0
cleanup() {
  local result=$?
  # A failed status probe must not leave the OCR worker frozen.
  if ((worker_paused)); then
    docker compose unpause worker || result=1
  fi
  if ((${#writers[@]})); then
    if ! docker compose start "${writers[@]}"; then
      echo "WARNING: API/worker restart failed; check the deployment now" >&2
      result=1
    fi
  fi
  rm -f -- "$dump"
  exit "$result"
}
trap cleanup EXIT

# Fail before downtime if credentials cannot open the remote repository.
restic snapshots --tag digital-archive >/dev/null
mapfile -t running < <(docker compose ps --status running --services)
for service in api worker; do
  for active in "${running[@]}"; do
    if [[ "$active" == "$service" ]]; then writers+=("$service"); break; fi
  done
done
# Stop the API first so it cannot queue another job during the worker check.
if [[ " ${writers[*]} " == *" api "* ]]; then
  docker compose stop --timeout 120 api
fi
if [[ " ${writers[*]} " == *" worker "* ]]; then
  deadline=$((SECONDS + BACKUP_WORKER_WAIT_SECONDS))
  while true; do
    # Pause before inspecting the database: the worker cannot claim a new job
    # between a zero count and its stop. A claim not yet committed rolls back.
    docker compose pause worker
    worker_paused=1
    processing=$(printf "SELECT count(*) FROM ocr_jobs WHERE status = 'processing';\n" |
      docker compose exec -T db sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At')
    if [[ "$processing" == 0 ]]; then
      # A zero-timeout stop records the container as intentionally stopped, so
      # its restart policy cannot bring it back during the database dump.
      docker compose stop --timeout 0 worker
      worker_paused=0
      break
    fi
    docker compose unpause worker
    worker_paused=0
    if ((SECONDS >= deadline)); then
      echo "OCR job remained active; backup aborted without interrupting it" >&2
      exit 1
    fi
    sleep 5
  done
fi

# pg_dump's custom format supports an isolated pg_restore verification later.
docker compose exec -T db sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$dump"
if [[ ! -s "$dump" ]]; then
  echo "Database dump is empty" >&2
  exit 1
fi
restic backup --tag digital-archive "$dump" "$media"

# Keep the write outage short: retention and pruning need no live-file access.
if ((${#writers[@]})); then
  docker compose start "${writers[@]}"
  writers=()
fi
rm -f -- "$dump"
restic check
restic forget --tag digital-archive --group-by tags \
  --keep-daily "$BACKUP_KEEP_DAILY" --keep-weekly "$BACKUP_KEEP_WEEKLY" \
  --keep-monthly "$BACKUP_KEEP_MONTHLY" --prune
restic snapshots --tag digital-archive
