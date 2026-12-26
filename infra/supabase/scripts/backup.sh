#!/usr/bin/env bash
# ============================================================================
# CafeRide self-hosted Supabase backup
#
#   scripts/backup.sh
#
# What it does (one UTC-timestamped set per run):
#   1. pg_dump -Fc of the whole database (auth + storage metadata + CafeRide
#      public schema/RLS/RPCs) from the running db container, verified with
#      pg_restore --list before anything is rotated.
#   2. tar.gz of the Storage API object volume (`storage-data` Docker volume,
#      archived through the storage image with its busybox tar).
#   3. Optional encryption (set at most one):
#        BACKUP_AGE_RECIPIENT           age -r <public key>
#        BACKUP_GPG_RECIPIENT           gpg --encrypt --recipient <id>
#        BACKUP_OPENSSL_PASSPHRASE_FILE openssl enc -aes-256-cbc -pbkdf2 (600k iters)
#   4. Local rotation: daily copies kept BACKUP_RETENTION_DAYS (14), Sunday
#      copies BACKUP_RETENTION_WEEKS (8), 1st-of-month copies
#      BACKUP_RETENTION_MONTHS (6).
#   5. Off-box sync to Cloudflare R2 via rclone (RCLONE_REMOTE) and/or the AWS
#      CLI (AWS_CLI_BUCKET, with AWS_ENDPOINT_URL / AWS_ACCESS_KEY_ID /
#      AWS_SECRET_ACCESS_KEY in the environment).
#
# Configuration: infra/supabase/.env, or BACKUP_ENV_FILE=/path/to/env.
# Run as root (systemd unit) or a user that can talk to the Docker daemon.
# Exits non-zero if any step — including off-box upload — fails.
# See docs/SUPABASE_SELF_HOSTING.md for the cron / systemd timer examples.
# ============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${BACKUP_ENV_FILE:-$STACK_DIR/.env}"
COMPOSE_FILE="$STACK_DIR/docker-compose.yml"

log() { printf '%s [backup] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { printf '%s [backup] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; exit 1; }

[[ -f "$ENV_FILE" ]] || die "env file not found: $ENV_FILE"
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

BACKUP_DIR="${BACKUP_DIR:-$STACK_DIR/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_RETENTION_WEEKS="${BACKUP_RETENTION_WEEKS:-8}"
BACKUP_RETENTION_MONTHS="${BACKUP_RETENTION_MONTHS:-6}"
POSTGRES_DB="${POSTGRES_DB:-postgres}"

[[ "$BACKUP_RETENTION_DAYS" =~ ^[0-9]+$ ]] || die "BACKUP_RETENTION_DAYS must be an integer"
[[ "$BACKUP_RETENTION_WEEKS" =~ ^[0-9]+$ ]] || die "BACKUP_RETENTION_WEEKS must be an integer"
[[ "$BACKUP_RETENTION_MONTHS" =~ ^[0-9]+$ ]] || die "BACKUP_RETENTION_MONTHS must be an integer"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/caferide-backup.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

DB_PATH="$WORK_DIR/caferide-db-$STAMP.dump"
STORAGE_PATH="$WORK_DIR/caferide-storage-$STAMP.tar.gz"

compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

command -v docker >/dev/null 2>&1 || die "docker CLI not found in PATH"
command -v tar >/dev/null 2>&1 || die "tar not found in PATH"

# --- 1. Database dump ---------------------------------------------------------
# Connects as `supabase_admin` over the container's trusted local socket: the
# local `postgres` role is not a superuser and cannot read/drop some objects
# owned by the Supabase roles during a restore.
log "dumping database '$POSTGRES_DB' (pg_dump -Fc)"
compose exec -T db pg_dump -U supabase_admin -d "$POSTGRES_DB" -Fc > "$DB_PATH"
[[ -s "$DB_PATH" ]] || die "pg_dump produced an empty file"
compose exec -T db pg_restore --list < "$DB_PATH" > /dev/null \
  || die "pg_restore --list could not read the fresh dump; refusing to rotate"
log "database dump OK ($(wc -c < "$DB_PATH" | tr -d ' ') bytes)"

# --- 2. Storage volume archive ------------------------------------------------
# One-off container using the storage image (busybox tar) so the Docker volume
# is archived directly; `-T` keeps tar's stdout binary-clean.
log "archiving storage volume (storage-data)"
compose run --rm --no-deps -T --entrypoint tar storage -C /var/lib/storage -czf - . > "$STORAGE_PATH"
[[ -s "$STORAGE_PATH" ]] || die "storage archive is empty"
log "storage archive OK ($(wc -c < "$STORAGE_PATH" | tr -d ' ') bytes)"

# --- 3. Optional encryption ---------------------------------------------------
encryptors=0
[[ -n "${BACKUP_AGE_RECIPIENT:-}" ]] && encryptors=$((encryptors + 1))
[[ -n "${BACKUP_GPG_RECIPIENT:-}" ]] && encryptors=$((encryptors + 1))
[[ -n "${BACKUP_OPENSSL_PASSPHRASE_FILE:-}" ]] && encryptors=$((encryptors + 1))
(( encryptors <= 1 )) || die "set at most one of BACKUP_AGE_RECIPIENT, BACKUP_GPG_RECIPIENT, BACKUP_OPENSSL_PASSPHRASE_FILE"

# Encrypts $1 and prints the resulting path. Fails hard rather than silently
# leaving plaintext behind when encryption was requested.
encrypt_file() {
  local src="$1" dst
  if [[ -n "${BACKUP_AGE_RECIPIENT:-}" ]]; then
    command -v age >/dev/null 2>&1 || die "BACKUP_AGE_RECIPIENT is set but 'age' is not installed"
    dst="$src.age"
    age -r "$BACKUP_AGE_RECIPIENT" -o "$dst" "$src"
  elif [[ -n "${BACKUP_GPG_RECIPIENT:-}" ]]; then
    command -v gpg >/dev/null 2>&1 || die "BACKUP_GPG_RECIPIENT is set but 'gpg' is not installed"
    dst="$src.gpg"
    gpg --batch --yes --quiet --trust-model always --recipient "$BACKUP_GPG_RECIPIENT" --output "$dst" --encrypt "$src"
  elif [[ -n "${BACKUP_OPENSSL_PASSPHRASE_FILE:-}" ]]; then
    command -v openssl >/dev/null 2>&1 || die "openssl is not installed"
    [[ -r "$BACKUP_OPENSSL_PASSPHRASE_FILE" ]] || die "cannot read BACKUP_OPENSSL_PASSPHRASE_FILE"
    dst="$src.enc"
    openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -in "$src" -out "$dst" -pass "file:$BACKUP_OPENSSL_PASSPHRASE_FILE"
  else
    printf '%s' "$src"
    return 0
  fi
  [[ -s "$dst" ]] || die "encryption of $(basename "$src") failed"
  rm -f "$src"
  printf '%s' "$dst"
}

if (( encryptors == 1 )); then
  log "encrypting archives"
  PLAIN_DB="$DB_PATH"
  PLAIN_STORAGE="$STORAGE_PATH"
  DB_PATH="$(encrypt_file "$PLAIN_DB")"
  STORAGE_PATH="$(encrypt_file "$PLAIN_STORAGE")"
  [[ "$DB_PATH" != "$PLAIN_DB" && "$STORAGE_PATH" != "$PLAIN_STORAGE" ]] || die "encryption did not produce ciphertext files"
else
  log "WARNING: no backup encryption configured (set BACKUP_AGE_RECIPIENT in .env)"
fi

DB_NAME="$(basename "$DB_PATH")"
STORAGE_NAME="$(basename "$STORAGE_PATH")"

# --- 4. Install locally + weekly/monthly hardlink rotation --------------------
for sub in daily weekly monthly; do
  mkdir -p "$BACKUP_DIR/$sub"
done
chmod 700 "$BACKUP_DIR" 2>/dev/null || true

install -m 600 "$DB_PATH" "$BACKUP_DIR/daily/$DB_NAME"
install -m 600 "$STORAGE_PATH" "$BACKUP_DIR/daily/$STORAGE_NAME"
log "saved daily/$DB_NAME and daily/$STORAGE_NAME"

# Hardlinks keep the longer-retention copies free until their daily file is pruned.
link_set() {
  local sub="$1"
  ln -f "$BACKUP_DIR/daily/$DB_NAME" "$BACKUP_DIR/$sub/$DB_NAME"
  ln -f "$BACKUP_DIR/daily/$STORAGE_NAME" "$BACKUP_DIR/$sub/$STORAGE_NAME"
}

DOW="$(date -u +%u)" # 7 = Sunday
DOM="$(date -u +%d)" # 01 = first day of the month
if [[ "$DOW" == "7" ]]; then
  link_set weekly
  log "weekly copy linked ($STAMP)"
fi
if [[ "$DOM" == "01" ]]; then
  link_set monthly
  log "monthly copy linked ($STAMP)"
fi

prune_dir() {
  local sub="$1" days="$2"
  while IFS= read -r old; do
    [[ -n "$old" ]] || continue
    log "pruned $sub/$(basename "$old")"
  done < <(find "$BACKUP_DIR/$sub" -type f -mtime +"$days" -print -delete)
}

prune_dir daily "$BACKUP_RETENTION_DAYS"
prune_dir weekly "$((BACKUP_RETENTION_WEEKS * 7))"
prune_dir monthly "$((BACKUP_RETENTION_MONTHS * 31))"

# --- 5. Off-box copy (Cloudflare R2) ------------------------------------------
uploaded=0
if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  command -v rclone >/dev/null 2>&1 || die "RCLONE_REMOTE is set but rclone is not installed"
  for sub in daily weekly monthly; do
    log "rclone sync $sub -> $RCLONE_REMOTE/$sub"
    rclone sync --fast-list "$BACKUP_DIR/$sub" "$RCLONE_REMOTE/$sub"
  done
  uploaded=1
fi
if [[ -n "${AWS_CLI_BUCKET:-}" ]]; then
  command -v aws >/dev/null 2>&1 || die "AWS_CLI_BUCKET is set but the aws CLI is not installed"
  for sub in daily weekly monthly; do
    log "aws s3 sync $sub -> ${AWS_CLI_BUCKET%/}/$sub"
    aws s3 sync "$BACKUP_DIR/$sub" "${AWS_CLI_BUCKET%/}/$sub" --delete --only-show-errors
  done
  uploaded=1
fi

if (( uploaded == 0 )); then
  log "WARNING: no off-box target configured (RCLONE_REMOTE / AWS_CLI_BUCKET); backup is local only"
else
  log "off-box copy finished"
fi

log "backup complete ($STAMP)"
