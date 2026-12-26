#!/usr/bin/env bash
# ============================================================================
# Restore a CafeRide self-hosted Supabase backup (scripts/backup.sh output).
#
#   scripts/restore.sh <db-dump> [storage-archive]
#
# Examples:
#   # encrypted backup (age); private key kept off-box:
#   BACKUP_AGE_IDENTITY=/root/caferide-backup.key scripts/restore.sh \
#     /var/backups/caferide/daily/caferide-db-20261226T033000Z.dump.age \
#     /var/backups/caferide/daily/caferide-storage-20261226T033000Z.tar.gz.age
#
#   # unencrypted backup, database only:
#   scripts/restore.sh /var/backups/caferide/daily/caferide-db-20261226T033000Z.dump
#
# WARNING: destructive. Stops the API containers, restores the full database
# dump in a single transaction (pg_restore --clean --if-exists) and, when a
# storage archive is given, replaces the `storage-data` Docker volume. Requires typing "restore"
# unless RESTORE_YES=1. Take a fresh backup first (scripts/backup.sh).
#
# Decryption is chosen from the file suffix:
#   .age -> age -d -i $BACKUP_AGE_IDENTITY
#   .gpg -> gpg --decrypt
#   .enc -> openssl enc -d (needs $BACKUP_OPENSSL_PASSPHRASE_FILE)
# ============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${BACKUP_ENV_FILE:-$STACK_DIR/.env}"
COMPOSE_FILE="$STACK_DIR/docker-compose.yml"

log() { printf '%s [restore] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { printf '%s [restore] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; exit 1; }

usage() {
  sed -n '2,27p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi
if [[ $# -lt 1 || $# -gt 2 ]]; then
  usage >&2
  exit 1
fi

DB_INPUT="$1"
STORAGE_INPUT="${2:-}"

[[ -f "$DB_INPUT" ]] || die "database dump not found: $DB_INPUT"
[[ -z "$STORAGE_INPUT" || -f "$STORAGE_INPUT" ]] || die "storage archive not found: $STORAGE_INPUT"
[[ -f "$ENV_FILE" ]] || die "env file not found: $ENV_FILE"

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a
POSTGRES_DB="${POSTGRES_DB:-postgres}"

command -v docker >/dev/null 2>&1 || die "docker CLI not found in PATH"
command -v tar >/dev/null 2>&1 || die "tar not found in PATH"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/caferide-restore.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

decrypt_to() {
  local src="$1" dst="$2"
  case "$src" in
    *.age)
      command -v age >/dev/null 2>&1 || die "age is required to decrypt $(basename "$src")"
      [[ -n "${BACKUP_AGE_IDENTITY:-}" && -r "${BACKUP_AGE_IDENTITY}" ]] || die "set BACKUP_AGE_IDENTITY to a readable age private key"
      age -d -i "$BACKUP_AGE_IDENTITY" -o "$dst" "$src"
      ;;
    *.gpg)
      command -v gpg >/dev/null 2>&1 || die "gpg is required to decrypt $(basename "$src")"
      gpg --batch --yes --quiet --output "$dst" --decrypt "$src"
      ;;
    *.enc)
      command -v openssl >/dev/null 2>&1 || die "openssl is required to decrypt $(basename "$src")"
      [[ -n "${BACKUP_OPENSSL_PASSPHRASE_FILE:-}" && -r "${BACKUP_OPENSSL_PASSPHRASE_FILE}" ]] || die "set BACKUP_OPENSSL_PASSPHRASE_FILE to a readable passphrase file"
      openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in "$src" -out "$dst" -pass "file:$BACKUP_OPENSSL_PASSPHRASE_FILE"
      ;;
    *)
      cp "$src" "$dst"
      ;;
  esac
  [[ -s "$dst" ]] || die "could not prepare $(basename "$src")"
}

# Prepare + verify everything BEFORE touching the running stack.
log "preparing archives"
decrypt_to "$DB_INPUT" "$WORK_DIR/db.dump"
DB_FILE="$WORK_DIR/db.dump"
STORAGE_FILE=""
if [[ -n "$STORAGE_INPUT" ]]; then
  decrypt_to "$STORAGE_INPUT" "$WORK_DIR/storage.tar.gz"
  STORAGE_FILE="$WORK_DIR/storage.tar.gz"
  tar -tzf "$STORAGE_FILE" >/dev/null || die "storage archive is not a readable tar.gz"
fi

compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

# Verify the dump is readable and stop the API containers (keep db running).
compose exec -T db pg_restore --list < "$DB_FILE" > /dev/null || die "pg_restore cannot read the database dump"
compose ps --status running --services >/dev/null 2>&1 || true

if [[ "${RESTORE_YES:-0}" != "1" ]]; then
  echo "This will REPLACE the database '$POSTGRES_DB'${STORAGE_FILE:+ and the storage-data volume} on $(hostname)."
  read -r -p "Type 'restore' to continue: " answer
  [[ "$answer" == "restore" ]] || die "aborted (no changes made)"
fi

log "stopping API containers (caddy, storage, rest, auth)"
compose stop caddy storage rest auth >/dev/null

# Runs as `supabase_admin` (superuser, trusted local socket inside the db
# container): the full dump contains Supabase-owned objects (extensions, event
# triggers, auth/storage schemas) that the non-superuser `postgres` role may
# not drop or recreate. --single-transaction + --exit-on-error means any
# failure rolls the whole database restore back.
log "restoring database '$POSTGRES_DB' (pg_restore --clean --if-exists --single-transaction)"
compose exec -T db pg_restore -U supabase_admin -d "$POSTGRES_DB" \
  --clean --if-exists --single-transaction --exit-on-error < "$DB_FILE"

if [[ -n "$STORAGE_FILE" ]]; then
  # storage is stopped; wipe the volume contents and unpack the archive with a
  # one-off container using the same image/volume mount.
  log "replacing storage-data volume contents from archive"
  compose run --rm --no-deps -T --entrypoint sh storage -c \
    'find /var/lib/storage -mindepth 1 -maxdepth 1 -exec rm -rf {} + && tar -C /var/lib/storage -xzf -' < "$STORAGE_FILE"
fi

log "starting stack"
compose up -d --wait

log "restore complete. Verify: curl -fsS https://\$API_DOMAIN/healthz, then smoke-test sign-in + history."
