#!/bin/bash
# RenkonOS alert notifier — posts an ntfy-compatible webhook on state
# transitions. Called by systemd `OnFailure=` units via renkonos-alert@.
#
# Usage: notify.sh <key> <alert|recover> <message>

set -euo pipefail

ENV_FILE=".env.prod"
# Same sourcing pattern as prod-deploy.sh:19-25: pull .env.prod into the real
# shell environment so RENKONOS_ALERT_WEBHOOK etc. don't need retyping.
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck source=/dev/null
  source "$ENV_FILE"
  set +a
fi

KEY="${1:?Usage: $0 <key> <alert|recover> <message>}"
STATE="${2:?Usage: $0 <key> <alert|recover> <message>}"
MESSAGE="${3:?Usage: $0 <key> <alert|recover> <message>}"

WEBHOOK="${RENKONOS_ALERT_WEBHOOK:-}"
REPEAT_SEC="${RENKONOS_ALERT_REPEAT_SEC:-1800}"
STATE_DIR="${RENKONOS_ALERT_STATE_DIR:-/var/lib/renkonos/alerts}"
STATE_FILE="$STATE_DIR/$KEY"

# No webhook configured (e.g. dev machine) — never fail the caller over this.
if [[ -z "$WEBHOOK" ]]; then
  echo "notify.sh: RENKONOS_ALERT_WEBHOOK not set, skipping" >&2
  exit 0
fi

mkdir -p "$STATE_DIR"

# GNU stat first (target host), BSD/macOS stat as fallback (local testing).
file_mtime() {
  stat -c%Y "$1" 2>/dev/null || stat -f%m "$1" 2>/dev/null || echo 0
}

send() {
  local priority="$1"
  curl -fsS --max-time 10 --retry 3 --retry-delay 5 \
    -H "Title: renkonos $KEY" \
    -H "Priority: $priority" \
    --data-binary "$MESSAGE" \
    "$WEBHOOK" >/dev/null
}

case "$STATE" in
  alert)
    # One page on the way down, then a repeat at most every REPEAT_SEC while
    # still broken — the health timer fires every 60s and would otherwise
    # page once a minute forever.
    if [[ ! -f "$STATE_FILE" ]]; then
      send urgent
      touch "$STATE_FILE"
    elif (( $(date +%s) - $(file_mtime "$STATE_FILE") >= REPEAT_SEC )); then
      send urgent
      touch "$STATE_FILE"
    fi
    ;;
  recover)
    # Only page recovery if we were actually in alert state.
    if [[ -f "$STATE_FILE" ]]; then
      send default
      rm -f "$STATE_FILE"
    fi
    ;;
  *)
    echo "notify.sh: unknown state '$STATE' (expected alert|recover)" >&2
    exit 1
    ;;
esac
