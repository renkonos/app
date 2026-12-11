#!/bin/bash
# Run a debug command against the prod host from a dev machine.
#
# Postgres is loopback-only on the host and .env.prod lives only in the deploy
# dir, so nothing here can run locally — this just forwards to the deploy dir
# over SSH and keeps the compose-file/env-file flags in one place.

set -euo pipefail

HOST="${RENKONOS_PROD_HOST:-renkonos}"
DIR="${RENKONOS_PROD_DIR:-/opt/renkonos}"
PROD_COMPOSE_FILE="${PROD_COMPOSE_FILE:-iac/docker-compose.prod-gpu.yml}"
COMPOSE="docker compose -f $PROD_COMPOSE_FILE --env-file .env.prod"

usage() {
  cat <<'EOF'
usage: scripts/prod.sh <command> [args]

  inspect-chat <id|url> [flags]   inspect a conversation (--traces, --full, ...)
  replay <workspaceId> <code>     replay one memory_query snippet
  deploy [service]                fast-forward origin/main and deploy via bun cli
  logs [service] [since]          service logs (default: dashboard 30m)
  trace <traceId> [since]         dashboard logs for one traceId
  doctor                          environment/config diagnostics
  health                          aggregate compose healthcheck state
  ps                              compose service status
  ref                             deployed commit + working-tree state
  run <cmd...>                    anything else, in the deploy dir

env: RENKONOS_PROD_HOST (default: renkonos), RENKONOS_PROD_DIR, PROD_COMPOSE_FILE
EOF
}

# One quoted string per arg so snippets with spaces/quotes survive the trip.
remote() {
  local cmd remote_dir
  cmd=$(printf '%q ' "$@")
  printf -v remote_dir '%q' "$DIR"
  ssh "$HOST" "cd $remote_dir && $cmd"
}

[[ $# -gt 0 ]] || { usage; exit 1; }
cmd="$1"
shift

case "$cmd" in
  deploy)
    # Pull the new CLI into the dedicated checkout before invoking host mode.
    # The second fetch/merge is intentional: bun cli deploy keeps the same
    # origin/main guard when called directly on the host.
    remote bash -lc 'git fetch origin && git merge --ff-only origin/main'
    remote bun cli deploy --host-mode --compose-file "$PROD_COMPOSE_FILE" "$@"
    ;;
  inspect-chat) remote bun cli inspect-chat "$@" ;;
  replay)
    [[ $# -ge 2 ]] || { echo "replay needs <workspaceId> <code>" >&2; exit 1; }
    remote bun cli replay-memory-query --workspace "$@"
    ;;
  logs)
    ssh "$HOST" "cd $DIR && $COMPOSE logs --since ${2:-30m} ${1:-dashboard}"
    ;;
  trace)
    [[ $# -ge 1 ]] || { echo "trace needs <traceId>" >&2; exit 1; }
    ssh "$HOST" "cd $DIR && $COMPOSE logs --since ${2:-30m} dashboard | grep '\"traceId\":\"$1\"'"
    ;;
  doctor) remote bun cli doctor "$@" ;;
  health) ssh "$HOST" "cd $DIR && PROD_COMPOSE_FILE=$PROD_COMPOSE_FILE ./scripts/health-check.sh" ;;
  ps) ssh "$HOST" "cd $DIR && $COMPOSE ps" ;;
  ref) ssh "$HOST" "cd $DIR && git log --oneline -1 && git status --short" ;;
  run) remote "$@" ;;
  -h | --help | help) usage ;;
  *) echo "unknown command: $cmd" >&2; usage; exit 1 ;;
esac
