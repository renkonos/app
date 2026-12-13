#!/bin/bash
# RenkonOS self-hosted CI runner helper. Builds, registers, and runs the
# GitHub Actions runner container that serves the image-build jobs
# (image-build in ci.yml, image in sidecars.yml).
#
# Usage:
#   ./scripts/runner.sh build [x64|arm64]   # build renkonos-runner:local via Dagger
#   sudo ./scripts/runner.sh init           # create /var/lib/renkonos-runner (once)
#   RUNNER_TOKEN=... ./scripts/runner.sh register   # register with GitHub (once)
#   ./scripts/runner.sh run                 # foreground; this is systemd's ExecStart
#   ./scripts/runner.sh status              # container state + registration
#   ./scripts/runner.sh stop                # graceful stop (finishes in-flight job)
#   RUNNER_TOKEN=... ./scripts/runner.sh unregister # remove from GitHub
#
# See docs/SELF_HOSTED_RUNNER.md. Nothing here touches the deployed stack.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

IMAGE="${RENKONOS_RUNNER_IMAGE:-renkonos-runner:local}"
CONTAINER="${RENKONOS_RUNNER_CONTAINER:-renkonos-runner}"

# Must match RUNNER_ROOT in dagger/src/runner.ts: the bind mount uses the same
# path inside and outside the container so container-based actions, which are
# started on the *host* daemon, resolve the runner's paths correctly.
RUNNER_ROOT="${RENKONOS_RUNNER_ROOT:-/var/lib/renkonos-runner}"
RUNNER_UID=1001

RUNNER_URL="${RUNNER_URL:-https://github.com/renkonos/renkonos}"
RUNNER_NAME="${RUNNER_NAME:-renkonos-build}"
RUNNER_LABELS="${RUNNER_LABELS:-self-hosted,renkonos-build}"

# Hard caps so a torch build can't starve Postgres/Ollama/the sidecars on the
# same box. These have to be on `docker run`, not on the systemd unit: the
# container is a child of the docker daemon, not of the unit, so the unit's
# MemoryMax=/CPUQuota= would constrain the `docker run` client and nothing else.
RUNNER_MEMORY="${RENKONOS_RUNNER_MEMORY:-24g}"
RUNNER_CPUS="${RENKONOS_RUNNER_CPUS:-6}"

require_socket() {
  if [[ ! -S /var/run/docker.sock ]]; then
    echo "❌ /var/run/docker.sock not found — is docker running?"
    exit 1
  fi
}

# The host's docker group GID varies per distro, so it can't be baked into the
# image; grant it at run time instead.
socket_gid() {
  stat -c %g /var/run/docker.sock 2>/dev/null || stat -f %g /var/run/docker.sock
}

require_image() {
  if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "❌ $IMAGE not found. Build it first: ./scripts/runner.sh build"
    exit 1
  fi
}

require_root_dir() {
  if [[ ! -d "$RUNNER_ROOT" ]]; then
    echo "❌ $RUNNER_ROOT missing. Create it once: sudo ./scripts/runner.sh init"
    exit 1
  fi
}

build() {
  # Dagger spells enum arguments by member *name*, not value — `--arch=X64`,
  # the same way sidecars.yml passes `--name=TTS`. Accept the lowercase spelling
  # a human would type and translate.
  local arch
  case "${1:-x64}" in
    x64|X64)     arch=X64 ;;
    arm64|ARM64) arch=ARM64 ;;
    *) echo "❌ unknown arch '$1' (expected x64 or arm64)"; exit 1 ;;
  esac
  echo "🔨 Building $IMAGE ($arch) via Dagger..."
  # dagger.json lives in dagger/, not the repo root — `-m .` fails with
  # "module name must be set". Matches prod-deploy.sh.
  (cd "$REPO_DIR" && dagger call -m ./dagger runner-image --arch="$arch" \
    export-image --name="$IMAGE")
  echo "✓ Build complete"
}

# Root-only, run once. The container's agent runs as uid 1001 (the agent refuses
# to run as root at all), so the bind-mounted tree has to be owned by that uid —
# systemd's StateDirectory= would create it owned by the unit's User= instead.
init() {
  if [[ "$(id -u)" != "0" ]]; then
    echo "❌ init needs root (it chowns $RUNNER_ROOT to uid $RUNNER_UID)"
    exit 1
  fi
  mkdir -p "$RUNNER_ROOT/runner" "$RUNNER_ROOT/_work"
  chown -R "$RUNNER_UID:$RUNNER_UID" "$RUNNER_ROOT"
  echo "✓ $RUNNER_ROOT ready (owned by uid $RUNNER_UID)"
}

# Shared `docker run` flags, into a global array (rather than echoed and
# re-split, which would mangle any value containing a space). No --network=host:
# the runner only needs outbound HTTPS to GitHub plus the docker socket.
RUN_ARGS=()
set_run_args() {
  RUN_ARGS=(
    --rm
    --memory "$RUNNER_MEMORY"
    --cpus "$RUNNER_CPUS"
    --group-add "$(socket_gid)"
    -v /var/run/docker.sock:/var/run/docker.sock
    -v "$RUNNER_ROOT:$RUNNER_ROOT"
    -e "RUNNER_URL=$RUNNER_URL"
    -e "RUNNER_NAME=$RUNNER_NAME"
    -e "RUNNER_LABELS=$RUNNER_LABELS"
  )
}

# One-shot: writes .runner/.credentials into $RUNNER_ROOT/runner and exits
# without starting the agent, so the long-running unit never holds a token.
# Token from Settings → Actions → Runners → New self-hosted runner (expires in
# an hour, single use).
register() {
  require_socket; require_image; require_root_dir
  if [[ -z "${RUNNER_TOKEN:-}" ]]; then
    echo "❌ RUNNER_TOKEN is required (repo Settings → Actions → Runners → New self-hosted runner)"
    exit 1
  fi
  echo "📝 Registering $RUNNER_NAME [$RUNNER_LABELS] with $RUNNER_URL..."
  set_run_args
  docker run "${RUN_ARGS[@]}" \
    -e RUNNER_CONFIG_ONLY=1 \
    -e "RUNNER_TOKEN=$RUNNER_TOKEN" \
    "$IMAGE"
  echo "✓ Registered. Start it with: systemctl start renkonos-runner"
}

run() {
  require_socket; require_image; require_root_dir
  if [[ ! -f "$RUNNER_ROOT/runner/.runner" ]]; then
    echo "❌ Not registered yet. Run: RUNNER_TOKEN=... ./scripts/runner.sh register"
    exit 1
  fi
  set_run_args
  # Foreground on purpose: systemd owns the lifecycle, and --name lets `stop`
  # find it.
  exec docker run "${RUN_ARGS[@]}" --name "$CONTAINER" "$IMAGE"
}

# SIGTERM makes run.sh finish the in-flight job first, so allow for a slow
# torch build rather than killing it mid-layer.
stop() {
  echo "🛑 Stopping $CONTAINER (waiting for any in-flight job)..."
  docker stop -t "${RENKONOS_RUNNER_STOP_TIMEOUT:-600}" "$CONTAINER" 2>/dev/null ||
    echo "ℹ️  $CONTAINER not running"
}

status() {
  echo "📊 RenkonOS runner status:"
  local state
  state=$(docker ps --filter "name=^/${CONTAINER}$" --format '{{.Status}}' 2>/dev/null || true)
  echo "container: ${state:-not running}"
  if [[ -f "$RUNNER_ROOT/runner/.runner" ]]; then
    echo "registration: present ($RUNNER_ROOT/runner/.runner)"
  else
    echo "registration: absent — run register"
  fi
  echo "work tree: $(du -sh "$RUNNER_ROOT/_work" 2>/dev/null | cut -f1 || echo n/a)"
}

# Deregisters from GitHub. Needs a *removal* token (same page as registration).
# Leaves $RUNNER_ROOT in place — deleting the work tree is a separate decision.
unregister() {
  require_image; require_root_dir
  if [[ -z "${RUNNER_TOKEN:-}" ]]; then
    echo "❌ RUNNER_TOKEN is required (repo Settings → Actions → Runners → remove)"
    exit 1
  fi
  stop
  docker run --rm \
    -v "$RUNNER_ROOT:$RUNNER_ROOT" \
    -e "RUNNER_TOKEN=$RUNNER_TOKEN" \
    --entrypoint bash "$IMAGE" \
    -c "cd $RUNNER_ROOT/runner && ./config.sh remove --token \"\$RUNNER_TOKEN\""
  echo "✓ Unregistered"
}

case "${1:-help}" in
  build)      build "${2:-x64}" ;;
  init)       init ;;
  register)   register ;;
  run)        run ;;
  stop)       stop ;;
  status)     status ;;
  unregister) unregister ;;
  *) echo "Usage: $0 {build [x64|arm64]|init|register|run|stop|status|unregister}"; exit 1 ;;
esac
