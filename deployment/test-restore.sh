#!/usr/bin/env bash
# Exercise the real restic restore and pg_restore flow with synthetic data only.
set -Eeuo pipefail
umask 077
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
test_root=$(mktemp -d /tmp/archive-restore-smoke.XXXXXX)
source_db="archive-smoke-$$"
cleanup() {
  docker rm -f "$source_db" >/dev/null 2>&1 || true
  # Never recursively remove a path except the fresh directory made above.
  if [[ "$test_root" == /tmp/archive-restore-smoke.* && -d "$test_root" && ! -L "$test_root" ]]; then
    rm -rf -- "$test_root"
  fi
}
trap cleanup EXIT

mkdir -p "$test_root/media" "$test_root/stage" "$test_root/repo" "$test_root/compose" "$test_root/bin"
touch "$test_root/compose/compose.yml"
printf 'synthetic scan only\n' >"$test_root/media/page-1.txt"
printf 'staging-only-password\n' >"$test_root/restic-password"
cat >"$test_root/backup.env" <<EOF
RESTIC_REPOSITORY=$test_root/repo
RESTIC_PASSWORD_FILE=$test_root/restic-password
ARCHIVE_MEDIA_HOST_PATH=$test_root/media
BACKUP_STAGING_DIR=$test_root/stage
BACKUP_COMPOSE_DIR=$test_root/compose
BACKUP_ALLOW_LOCAL_REPOSITORY=1
EOF
# Route only Compose calls to a test double; real Docker still runs the two
# isolated PostgreSQL containers used to create and verify the dump.
cat >"$test_root/bin/docker" <<'EOF'
#!/usr/bin/env bash
if [[ ${1:-} == compose ]]; then
  shift
  case "${1:-}" in
    ps) printf 'api\nworker\n' ;;
    stop|start) printf '%s\n' "$1" >>"$TEST_COMPOSE_LOG" ;;
    exec) /usr/bin/docker exec "$TEST_SOURCE_DB" sh -c 'exec pg_dump -U postgres -d synthetic -Fc' ;;
    *) echo "Unexpected Compose command: $*" >&2; exit 1 ;;
  esac
else
  exec /usr/bin/docker "$@"
fi
EOF
chmod 700 "$test_root/bin/docker"
export RESTIC_REPOSITORY="$test_root/repo" RESTIC_PASSWORD_FILE="$test_root/restic-password"
restic init >/dev/null

# The source database is disposable; the test never connects to the archive DB.
docker run -d --name "$source_db" --network none -e POSTGRES_PASSWORD=staging-only postgres:17 >/dev/null
for attempt in {1..30}; do
  if docker exec "$source_db" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$source_db" pg_isready -U postgres >/dev/null
docker exec "$source_db" createdb -U postgres synthetic
docker exec "$source_db" psql -U postgres -d synthetic -c "CREATE TABLE document (reference text NOT NULL); INSERT INTO document VALUES ('TEST-001');" >/dev/null
export TEST_SOURCE_DB="$source_db" TEST_COMPOSE_LOG="$test_root/compose.log"
BACKUP_ENV_FILE="$test_root/backup.env" PATH="$test_root/bin:$PATH" bash "$script_dir/backup.sh" >/dev/null
if [[ -e "$test_root/stage/database.dump" ]]; then
  echo "Backup left an unencrypted database dump on disk" >&2
  exit 1
fi
if [[ $(cat "$test_root/compose.log") != $'stop\nstart' ]]; then
  echo "Backup did not stop and restart its test writers" >&2
  exit 1
fi
snapshot=$(restic snapshots --tag digital-archive --json | jq -r '.[-1].short_id')
if [[ -z "$snapshot" || "$snapshot" == null ]]; then
  echo "Backup did not create a snapshot" >&2
  exit 1
fi
BACKUP_ENV_FILE="$test_root/backup.env" bash "$script_dir/restore-staging.sh" "$snapshot" "$test_root/restored"
cmp "$test_root/media/page-1.txt" "$test_root/restored/${test_root#/}/media/page-1.txt"
echo "Synthetic restore smoke test passed"
