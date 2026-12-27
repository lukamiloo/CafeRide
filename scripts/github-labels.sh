#!/usr/bin/env bash
#
# Sync GitHub labels from .github/labels.yml using the GitHub REST API (curl).
#
# Usage:
#   GITHUB_TOKEN=<token> scripts/github-labels.sh
#   GH_TOKEN=<token> scripts/github-labels.sh
#   scripts/github-labels.sh            # falls back to `gh auth token` if gh exists
#
# Optional: GITHUB_REPOSITORY=owner/repo (otherwise derived from `origin`).
# Requires curl and a token with Issues/Pull requests write access (classic: repo;
# fine-grained: Issues read/write). Creates missing labels and updates existing
# ones (color + description).

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="$ROOT/.github/labels.yml"
API="${GITHUB_API_URL:-https://api.github.com}"

TOKEN="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
if [ -z "$TOKEN" ] && command -v gh >/dev/null 2>&1; then
  TOKEN="$(gh auth token 2>/dev/null || true)"
fi
if [ -z "$TOKEN" ]; then
  echo "error: set GITHUB_TOKEN/GH_TOKEN (or authenticate gh) before running." >&2
  exit 1
fi

REPO="${GITHUB_REPOSITORY:-}"
if [ -z "$REPO" ]; then
  remote="$(git -C "$ROOT" remote get-url origin 2>/dev/null || true)"
  case "$remote" in
    git@github.com:*) REPO="${remote#git@github.com:}" ;;
    https://github.com/*) REPO="${remote#https://github.com/}" ;;
    ssh://git@github.com/*) REPO="${remote#ssh://git@github.com/}" ;;
  esac
  REPO="${REPO%.git}"
fi
if [ -z "$REPO" ] || [[ "$REPO" != */* ]]; then
  echo "error: could not determine owner/repo; set GITHUB_REPOSITORY=owner/repo." >&2
  exit 1
fi

if [ ! -f "$MANIFEST" ]; then
  echo "error: manifest not found at $MANIFEST" >&2
  exit 1
fi

urlencode() {
  local s="$1"
  s="${s//%/%25}"
  s="${s//:/%3A}"
  s="${s//\//%2F}"
  s="${s// /%20}"
  printf '%s' "$s"
}

# Parse the simple flat manifest format (name/color/description per label).
# Emits tab-separated name, color, description.
parse_labels() {
  awk '
    /^[[:space:]]*-[[:space:]]+name:/ {
      if (name != "") print name "\t" color "\t" desc
      name = $0; sub(/^[[:space:]]*-[[:space:]]+name:[[:space:]]*/, "", name); gsub(/^"|"$/, "", name)
      color = ""; desc = ""; next
    }
    /^[[:space:]]+color:/ {
      color = $0; sub(/^[[:space:]]+color:[[:space:]]*/, "", color); gsub(/^"|"$/, "", color); next
    }
    /^[[:space:]]+description:/ {
      desc = $0; sub(/^[[:space:]]+description:[[:space:]]*/, "", desc); gsub(/^"|"$/, "", desc); next
    }
    END { if (name != "") print name "\t" color "\t" desc }
  ' "$MANIFEST"
}

api() {
  curl -fsS -H "Authorization: Bearer $TOKEN" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" "$@"
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

TMP_BODY="$(mktemp)"
trap 'rm -f "$TMP_BODY"' EXIT

count=0
while IFS=$'\t' read -r name color description; do
  [ -n "$name" ] || continue
  encoded="$(urlencode "$name")"
  escaped_name="$(json_escape "$name")"
  escaped_desc="$(json_escape "$description")"
  status="$(curl -sS -o "$TMP_BODY" -w '%{http_code}' \
    -H "Authorization: Bearer $TOKEN" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "$API/repos/$REPO/labels/$encoded")"
  case "$status" in
    200)
      api -X PATCH -H "Content-Type: application/json" \
        -d "{\"new_name\":\"$escaped_name\",\"color\":\"$color\",\"description\":\"$escaped_desc\"}" \
        "$API/repos/$REPO/labels/$encoded" >/dev/null
      echo "updated  $name"
      ;;
    404)
      api -X POST -H "Content-Type: application/json" \
        -d "{\"name\":\"$escaped_name\",\"color\":\"$color\",\"description\":\"$escaped_desc\"}" \
        "$API/repos/$REPO/labels" >/dev/null
      echo "created  $name"
      ;;
    *)
      echo "error: unexpected HTTP $status while checking label '$name':" >&2
      cat "$TMP_BODY" >&2
      exit 1
      ;;
  esac
  count=$((count + 1))
done < <(parse_labels)

echo "Synced $count labels in $REPO."
