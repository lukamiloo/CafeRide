#!/usr/bin/env bash
# ============================================================================
# Generate the secret values required by infra/supabase/.env.
#
#   ./scripts/generate-secrets.sh            print KEY=VALUE lines to stdout
#   ./scripts/generate-secrets.sh --write    create .env from .env.example with
#                                            the secrets filled in (refuses to
#                                            overwrite an existing .env)
#
# POSTGRES_PASSWORD  -> openssl rand -hex 24 (URL-safe: it is embedded in
#                       internal postgres:// connection URLs)
# JWT_SECRET         -> openssl rand -hex 32 (HS256 signing secret)
# ANON_KEY           -> HS256 JWT {role: anon}         signed with JWT_SECRET
# SERVICE_ROLE_KEY   -> HS256 JWT {role: service_role} signed with JWT_SECRET
#                       (server-only; never bundle into the desktop client)
#
# Requires openssl and python3 (standard library only).
# ============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MODE="${1:-print}"

die() { echo "error: $*" >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || die "openssl is required"
command -v python3 >/dev/null 2>&1 || die "python3 is required"

case "$MODE" in
  print|--write) ;;
  *) die "usage: $0 [--write]" ;;
esac

POSTGRES_PASSWORD="$(openssl rand -hex 24)"
JWT_SECRET="$(openssl rand -hex 32)"

# Build the two API keys. They are long-lived (10 years) like the Supabase
# demo keys; rotate by regenerating JWT_SECRET + keys (everyone re-signs in).
KEYS="$(JWT_SECRET="$JWT_SECRET" python3 - <<'PY'
import base64, hashlib, hmac, json, os, time

def b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")

secret = os.environ["JWT_SECRET"].encode("utf-8")
now = int(time.time())
exp = now + 10 * 365 * 24 * 3600
header = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
for role, var in (("anon", "ANON_KEY"), ("service_role", "SERVICE_ROLE_KEY")):
    payload = b64url(json.dumps(
        {"role": role, "iss": "supabase", "iat": now, "exp": exp},
        separators=(",", ":"),
    ).encode())
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = b64url(hmac.new(secret, signing_input, hashlib.sha256).digest())
    print(f"{var}={header}.{payload}.{sig}")
PY
)"

if [[ "$MODE" == "--write" ]]; then
  ENV_FILE="$STACK_DIR/.env"
  [[ -f "$STACK_DIR/.env.example" ]] || die ".env.example not found in $STACK_DIR"
  [[ ! -e "$ENV_FILE" ]] || die "$ENV_FILE already exists; move it away first"

  POSTGRES_PASSWORD="$POSTGRES_PASSWORD" JWT_SECRET="$JWT_SECRET" KEYS="$KEYS" \
  python3 - "$STACK_DIR/.env.example" "$ENV_FILE" <<'PY'
import os, sys

src, dst = sys.argv[1], sys.argv[2]
values = {
    "POSTGRES_PASSWORD": os.environ["POSTGRES_PASSWORD"],
    "JWT_SECRET": os.environ["JWT_SECRET"],
}
for line in os.environ["KEYS"].splitlines():
    key, _, value = line.partition("=")
    values[key] = value

out = []
replaced = set()
for line in open(src, encoding="utf-8").read().splitlines():
    stripped = line.lstrip()
    key = line.split("=", 1)[0] if ("=" in line and not stripped.startswith("#")) else None
    if key in values:
        out.append(f"{key}={values[key]}")
        replaced.add(key)
    else:
        out.append(line)

missing = sorted(set(values) - replaced)
if missing:
    sys.exit(f"error: these keys were not found in .env.example: {', '.join(missing)}")

with open(dst, "w", encoding="utf-8") as fh:
    fh.write("\n".join(out) + "\n")
PY
  chmod 600 "$ENV_FILE"
  echo "Wrote $ENV_FILE (mode 600) with freshly generated secrets."
  echo "Next: edit API_DOMAIN / API_EXTERNAL_URL / SUPABASE_PUBLIC_URL and the SMTP_* values, then: docker compose up -d"
else
  echo "POSTGRES_PASSWORD=$POSTGRES_PASSWORD"
  echo "JWT_SECRET=$JWT_SECRET"
  echo "$KEYS"
fi
