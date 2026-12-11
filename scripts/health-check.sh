#!/bin/bash
# RenkonOS health monitor (run from the repo/deploy dir, e.g. via systemd timer).
#
# Sources of truth are the per-service healthchecks in iac/docker-compose.prod.yml —
# this script just surfaces their aggregate state, so it stays correct as
# services/profiles come and go.

set -euo pipefail

# Override for the GPU host: PROD_COMPOSE_FILE=iac/docker-compose.prod-gpu.yml
# (resolved below, after .env.prod is sourced, so a value pinned there applies).
ENV_FILE=".env.prod"
LOG_FILE="${LOG_FILE:-/var/log/renkonos/health-check.log}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Same sourcing pattern as prod-deploy.sh and notify.sh: this script's own
# settings (RENKONOS_BACKUP_DIR, RENKONOS_DISK_WARN_PCT) live in .env.prod, and
# without this they were only ever their defaults — so the backup-filesystem
# check silently probed /mnt/data/renkonos-backups, a path that does not exist on
# the GPU host, and skipped. A disk check that quietly checks nothing is worse
# than none: it reports "disk OK" for the volume that isn't filling up.
#
# An already-exported value still wins, so the unit's
# Environment=PROD_COMPOSE_FILE keeps precedence over the file's.
_cli_prod_compose_file="${PROD_COMPOSE_FILE:-}"
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck source=/dev/null
  source "$ENV_FILE"
  set +a
fi
PROD_COMPOSE_FILE="${_cli_prod_compose_file:-${PROD_COMPOSE_FILE:-iac/docker-compose.prod.yml}}"
COMPOSE="docker compose -f $PROD_COMPOSE_FILE --env-file .env.prod"

log() {
  echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] $*" >> "$LOG_FILE"
}

fail() {
  log "ERROR: $1"
  # || true: a webhook hiccup must not mask the real (unhealthy) exit code.
  "$SCRIPT_DIR/notify.sh" health alert "$1" || true
  exit 1
}

# Full disk fails deploys outright and Postgres handles ENOSPC badly, so this
# runs before the compose table check below — a broken stack still proves
# this branch fires. `df -P` (POSIX, one line per filesystem) parses reliably
# with awk across BSD and GNU; `df -h`'s human-readable sizes don't.
check_disk() {
  local mount="$1"
  local warn_pct="${RENKONOS_DISK_WARN_PCT:-85}"
  local line pct
  line=$(df -P "$mount" 2>/dev/null | tail -n 1) || return 0
  pct=$(echo "$line" | awk '{ gsub("%", "", $5); print $5 }')
  if [[ -z "$pct" ]]; then
    return 0
  fi
  if (( pct > warn_pct )); then
    fail "$mount at ${pct}% (threshold ${warn_pct}%)"
  fi
  log "disk OK: $mount at ${pct}%"
}

# A wedged docker daemon makes `docker info` hang rather than fail, and the
# `||` fallback below never fires because there's no exit code to catch — the
# whole check would block forever. Bound it; the default root is right on every
# stock install anyway. (`timeout` is GNU coreutils: present on the Linux
# target, often absent on a macOS dev box, so probe for it.)
if command -v timeout >/dev/null 2>&1; then
  docker_root=$(timeout 5 docker info --format '{{.DockerRootDir}}' 2>/dev/null || echo "/var/lib/docker")
else
  docker_root=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || echo "/var/lib/docker")
fi
check_disk "$docker_root"

backup_dir="${RENKONOS_BACKUP_DIR:-/mnt/data/renkonos-backups}"
if [[ -d "$backup_dir" ]]; then
  check_disk "$backup_dir"
fi

# Ollama's GPU discovery can time out at service start and silently fall back to
# CPU: `ollama serve` stays up, /api/tags answers, /metrics records no fallback
# (a slow-but-working provider never takes an error path), and every container
# stays healthy. Inference just gets an order of magnitude slower, indefinitely,
# with nothing to notice — a real 2026-08-04 occurrence found only by running
# `doctor` by hand.
#
# Paged under its own key rather than folded into the services tally: a
# CPU-fallback stack is degraded, not down, and lumping it in would make the
# services alert name services that are in fact fine.
#
# The probe is passive (see scripts/ollama-gpu-probe.ts) — no warmup request, so
# the 60s cadence cannot pin a model in VRAM and defeat OLLAMA_KEEP_ALIVE. The
# cost is that an idle Ollama tells us nothing; in normal use something is loaded
# most of the time.
check_ollama_gpu() {
  # Every skip is logged. The first version of this returned silently on each
  # guard, and when it turned out to skip on the prod host — while working when
  # run by hand — there was nothing to debug from. A check that can quietly
  # decline to check is the failure mode this whole check exists to fix.
  if ! command -v nvidia-smi >/dev/null 2>&1; then
    log "ollama GPU check skipped: nvidia-smi not on PATH ($PATH)"
    return 0
  fi
  # RENKONOS_BUN_BIN escapes the case this actually hit: /usr/local/bin/bun was a
  # symlink into a 0700 home, so `command -v bun` fails for User=renkonos while
  # working for the human who installed it. `doctor` checks for that directly.
  local bun_bin="${RENKONOS_BUN_BIN:-bun}"
  if ! command -v "$bun_bin" >/dev/null 2>&1; then
    log "ollama GPU check skipped: '$bun_bin' not executable by $(id -un) (PATH=$PATH)"
    return 0
  fi
  local nvidia_err
  if ! nvidia_err=$(nvidia-smi -L 2>&1); then
    log "ollama GPU check skipped: nvidia-smi -L failed: ${nvidia_err//$'\n'/ }"
    return 0
  fi

  local verdict kind model pct probe_err probe_err_file
  probe_err_file=$(mktemp)
  if ! verdict=$("$bun_bin" "$SCRIPT_DIR/ollama-gpu-probe.ts" 2>"$probe_err_file"); then
    probe_err=$(tr '\n' ' ' < "$probe_err_file")
    rm -f "$probe_err_file"
    log "ollama GPU check skipped: probe exited non-zero: ${probe_err:-no stderr}"
    return 0
  fi
  rm -f "$probe_err_file"
  read -r kind model pct <<< "$verdict"

  case "$kind" in
    cpu)
      log "FAIL: ollama serving $model on CPU (${pct}% VRAM-resident)"
      # Not `fail`: that exits 1 under the services key. This is its own signal.
      "$SCRIPT_DIR/notify.sh" gpu alert \
        "ollama fell back to CPU: $model at ${pct}% VRAM. Fix: sudo systemctl restart ollama" || true
      ;;
    gpu)
      log "OK: ollama GPU-backed ($model at ${pct}% VRAM)"
      "$SCRIPT_DIR/notify.sh" gpu recover "ollama GPU-backed ($model at ${pct}% VRAM)" || true
      ;;
    *)
      # idle / unknown: deliberately neither alert nor recover — clearing a real
      # alert because no model happens to be loaded would be a lie.
      log "ollama GPU state indeterminate: $verdict"
      ;;
  esac
}

# Read the table before looping. Feeding the loop from a process substitution
# swallowed compose's exit status: a dead docker daemon produced zero rows and
# the script then reported "All services healthy".
if ! ps_table=$($COMPOSE ps --all --format '{{.Name}}'$'\t''{{.State}}'$'\t''{{.Health}}' 2>&1); then
  fail "docker compose ps failed: $ps_table"
fi
if [[ -z "${ps_table//[[:space:]]/}" ]]; then
  fail "docker compose ps returned no services — stack is down"
fi

failed=0
failed_names=()
while IFS=$'\t' read -r name state health; do
  # migrate is a one-shot job; exited(0) is its healthy state.
  if [[ "$name" == *migrate* ]]; then
    continue
  fi
  if [[ "$state" != "running" || ( -n "$health" && "$health" != "healthy" ) ]]; then
    log "FAIL: $name state=$state health=${health:-n/a}"
    failed=$((failed + 1))
    failed_names+=("$name")
  else
    log "OK: $name"
  fi
done <<< "$ps_table"

# Under RENKONOS_RUNTIME=native the app services are systemd --user units of a
# human account, not containers, so the compose table above cannot see them (and
# silently passes with them down). This unit runs as a different user and cannot
# query that manager, so probe what any user can see: the HTTP ports, and the
# worker's process (it has no port).
if [[ "${RENKONOS_RUNTIME:-docker}" == "native" ]]; then
  native_check() {
    local name="$1"
    shift
    if "$@" >/dev/null 2>&1; then
      log "OK: $name (native)"
    else
      log "FAIL: $name (native) not answering"
      failed=$((failed + 1))
      failed_names+=("$name")
    fi
  }
  native_check dashboard curl -fsSL --max-time 5 "http://127.0.0.1:4860/"
  native_check mcp-server curl -fsS --max-time 5 -H "X-API-Key: ${RENKONOS_API_KEY:-}" \
    "http://127.0.0.1:${RENKONOS_PORT:-4861}/"
  native_check web-extractor curl -fsS --max-time 5 "http://127.0.0.1:4862/health"
  native_check ingestion-worker pgrep -f "apps/ingestion-worker/index.ts"
fi

# The CI runner isn't part of the compose stack, so the table above can't see
# it. Only checked when the unit is enabled, which keeps this a no-op on a host
# that never adopted it. Folded into the same tally rather than failing early, so
# one stopped runner doesn't hide which services are also down. Catches "the
# runner is gone" — a container that's up but no longer polling GitHub still
# looks healthy here; the runners page in repo settings is the truth for that.
if command -v systemctl >/dev/null 2>&1 &&
  systemctl is-enabled --quiet renkonos-runner.service 2>/dev/null; then
  runner_name="${RENKONOS_RUNNER_CONTAINER:-renkonos-runner}"
  if docker ps --filter "name=^/${runner_name}$" --quiet | grep -q .; then
    log "OK: $runner_name"
  else
    log "FAIL: $runner_name not running (renkonos-runner.service is enabled)"
    failed=$((failed + 1))
    failed_names+=("$runner_name")
  fi
fi

if [ "$failed" -gt 0 ]; then
  fail "$failed services unhealthy: ${failed_names[*]}"
fi

log "All services healthy"
"$SCRIPT_DIR/notify.sh" health recover "all services healthy" || true

# After the services verdict: this is a degradation check, and a down stack is
# the more urgent story when both are true.
check_ollama_gpu
