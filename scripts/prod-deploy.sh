#!/bin/bash
# RenkonOS production build & deploy helper.
#
# Usage:
#   ./scripts/prod-deploy.sh build        # Build prod app image
#   ./scripts/prod-deploy.sh build-sidecars # Build all Dagger sidecar images
#   ./scripts/prod-deploy.sh deploy [svc...]  # build + migrate + recreate app services (default: all) + health-check
#   ./scripts/prod-deploy.sh up           # Start production stack
#   ./scripts/prod-deploy.sh down         # Stop production stack
#   ./scripts/prod-deploy.sh logs [svc]   # View logs
#   ./scripts/prod-deploy.sh push [tag]   # Build & push to registry
#   ./scripts/prod-deploy.sh backup [dir] # pg_dump into dir (default ./backups)
#   ./scripts/prod-deploy.sh restore-check [file] # restore a dump into a throwaway container and sanity-check it
#   ./scripts/prod-deploy.sh prune         # reclaim disk: dangling images + (if supported) Dagger build cache
#   ./scripts/prod-deploy.sh status       # docker compose ps
#   ./scripts/prod-deploy.sh serve        # foreground `up` for renkonos.service (infra only when native)
#
# RENKONOS_RUNTIME=native (set in .env.prod) runs the app services — dashboard,
# mcp-server, web-extractor, ingestion-worker — directly on Bun as systemd --user
# units (scripts/service.ts) instead of in containers. Postgres, the sidecars,
# searxng and the browser stay in compose. `deploy` then skips the Dagger image
# build: it installs deps, builds the dashboard, migrates, and restarts units.
#
# Run from a git checkout of the repo at the ref you want deployed, e.g.:
#   cd /opt/renkonos && git fetch && git checkout <ref> && ./scripts/prod-deploy.sh deploy

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE=".env.prod"

# `--env-file` only guarantees ${VAR} interpolation inside the compose file —
# it does not reliably set Compose's own CLI variables (COMPOSE_PROFILES,
# COMPOSE_PROJECT_NAME, ...) across versions, and it can't set PROD_COMPOSE_FILE
# at all (that's this script's own variable, not Compose's). Source .env.prod
# into the real shell environment before resolving either one, so a value
# pinned there (e.g. PROD_COMPOSE_FILE=iac/docker-compose.prod-gpu.yml, or
# COMPOSE_PROFILES for whichever profile-gated sidecars a given compose file
# gates) takes effect without having to be retyped on every invocation.
# Precedence: an already-exported CLI var still wins over .env.prod.
_cli_prod_compose_file="${PROD_COMPOSE_FILE:-}"
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck source=/dev/null
  source "$ENV_FILE"
  set +a
fi

# Override for the GPU host: PROD_COMPOSE_FILE=iac/docker-compose.prod-gpu.yml —
# omitting it there is a real footgun: iac/docker-compose.prod.yml profile-gates
# reranker/extraction/resolution/tts/stt, while iac/docker-compose.prod-gpu.yml
# only profile-gates ollama/tts. Running the wrong file leaves the other's
# profile-gated services invisible to `down`/`up` even though they're on the
# same network, so a subsequent `up` fails trying to recreate that network
# with active endpoints it doesn't know about. A real incident on 2026-07-28
# was this exact mismatch on what is in fact the GPU host.
PROD_COMPOSE_FILE="${_cli_prod_compose_file:-${PROD_COMPOSE_FILE:-iac/docker-compose.prod.yml}}"
COMPOSE="docker compose -f $PROD_COMPOSE_FILE --env-file .env.prod"

# Where `backup` writes and `restore-check` reads, when no path is passed.
# Comes from .env.prod (sourced above) so the location is pinned per host in
# one place instead of hardcoded into each systemd unit's ExecStart — the
# units shipped pointing at /mnt/data/renkonos-backups, a path that never
# existed on the GPU host, so enabling their timers would have failed every
# run. `./backups` keeps the previous behaviour for a bare dev invocation.
DEFAULT_BACKUP_DIR="${RENKONOS_BACKUP_DIR:-./backups}"

# Services built from the prod Dagger image (dagger/, see prod-image()) that
# a deploy needs to recreate. postgres/reranker/ollama/sidecars are
# untouched — they don't use this image.
APP_SERVICES=(dashboard mcp-server web-extractor ingestion-worker)

# `docker` (default) or `native`; see the header. Pinned in .env.prod.
RUNTIME="${RENKONOS_RUNTIME:-docker}"

is_native() { [[ "$RUNTIME" == "native" ]]; }

# Everything compose defines except the app services and their one-shot
# migrate job — i.e. what still runs in containers under the native runtime.
infra_services() {
  $COMPOSE config --services | grep -vxF -f <(printf '%s\n' migrate "${APP_SERVICES[@]}")
}

native_services() {
  bun run scripts/service.ts "$@"
}

# Reject names outside APP_SERVICES (shared by both runtimes).
check_app_services() {
  local svc
  for svc in "$@"; do
    if [[ ! " ${APP_SERVICES[*]} " =~ " $svc " ]]; then
      echo "❌ Unknown app service: $svc (expected one of: ${APP_SERVICES[*]})"
      exit 1
    fi
  done
}

# Check .env.prod exists and has safe permissions
check_env() {
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "❌ $ENV_FILE not found. Copy from .env.prod.example and fill in values."
    exit 1
  fi

  # stat's flags differ between BSD (macOS) and GNU (Linux); probe once, then
  # read both mode and group with the flavour that worked.
  local mode group
  if mode=$(stat -f%Lp "$ENV_FILE" 2>/dev/null); then
    group=$(stat -f%Sg "$ENV_FILE")
  elif mode=$(stat -c%a "$ENV_FILE" 2>/dev/null); then
    group=$(stat -c%G "$ENV_FILE")
  else
    echo "❌ stat failed on $ENV_FILE"
    exit 1
  fi

  # Two properties matter for a file holding prod secrets: it must not be
  # readable outside the intended set, and whoever invoked this must be able to
  # read it. Ownership by $USER is neither — the systemd units run as
  # User=renkonos Group=docker while a human owns the file they edit, so an
  # owner-identity check rejects every timer-driven invocation, at any mode.
  #
  # Owner-only (600/400) is the interactive case. Group-readable (640/440) is
  # allowed only for group docker: the group both the humans and the systemd
  # user are already in, so it widens the reader set to exactly them.
  case "$mode" in
    600 | 400) ;;
    640 | 440)
      if [[ "$group" != "docker" ]]; then
        echo "❌ $ENV_FILE is mode $mode but group is '$group', not 'docker'"
        echo "   Fix: chgrp docker $ENV_FILE"
        exit 1
      fi
      ;;
    *)
      echo "❌ $ENV_FILE has permissive mode: $mode (want 600, 400, or 640/440 with group docker)"
      echo "   Fix: chmod 600 $ENV_FILE"
      exit 1
      ;;
  esac

  if [[ ! -r "$ENV_FILE" ]]; then
    echo "❌ $ENV_FILE is not readable by $(id -un)"
    echo "   Fix: chgrp docker $ENV_FILE && chmod 640 $ENV_FILE"
    exit 1
  fi
}

# Build production image via the Dagger module (dagger/) — same prod-image()
# function CI uses for the GHCR release publish, so a deploy here gets the
# same workspace-manifest-completeness check instead of a plain `docker build`
# silently missing a new package. `export-image` loads straight into the
# local Docker daemon, no tarball round-trip. Requires `dagger` on PATH.
build() {
  local git_sha
  git_sha="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
  echo "🔨 Building renkonos-app:prod (commit $git_sha) via Dagger..."
  dagger call -m ./dagger prod-image --source=. --git-sha="$git_sha" \
    export-image --name=renkonos-app:prod
  echo "✓ Build complete"
}

# Build the four RenkonOS-owned sidecar images via Dagger. This is deliberately
# separate from `build`: sidecars are multi-GB ML images and an app-only deploy
# should not rebuild or replace their running containers. Run this once on a
# clean host, or whenever sidecar code/dependencies change.
build_sidecars() {
  check_env

  local sidecar ref
  for sidecar in EXTRACTION RESOLUTION TTS STT; do
    case "$sidecar" in
      EXTRACTION) ref="renkonos-extraction-sidecar:latest" ;;
      RESOLUTION) ref="renkonos-resolution-sidecar:latest" ;;
      TTS) ref="renkonos-tts-sidecar:latest" ;;
      STT) ref="renkonos-stt-sidecar:latest" ;;
    esac

    echo "🔨 Building $ref via Dagger..."
    if [[ "$sidecar" == "TTS" && -n "${HF_TOKEN:-}" ]]; then
      dagger call -m ./dagger sidecar-image --source=. --name="$sidecar" \
        --hf-token=env:HF_TOKEN export-image --name="$ref"
    else
      dagger call -m ./dagger sidecar-image --source=. --name="$sidecar" \
        export-image --name="$ref"
    fi
    echo "✓ $ref ready"
  done
}

# Poll `docker compose ps` for the given services until each reports
# state=running and (if it has a healthcheck) health=healthy, mirroring the
# aggregate check in scripts/health-check.sh.
wait_healthy() {
  local services=("$@")
  local attempt=0
  local max_attempts=24 # 24 * 5s = 2 minutes

  echo "🩺 Waiting for services to report healthy: ${services[*]}"
  while (( attempt < max_attempts )); do
    local failed=0
    while IFS=$'\t' read -r name state health; do
      if [[ "$state" != "running" || ( -n "$health" && "$health" != "healthy" ) ]]; then
        failed=1
      fi
    done < <($COMPOSE ps --format '{{.Name}}\t{{.State}}\t{{.Health}}' "${services[@]}")

    if (( failed == 0 )); then
      echo "✓ All services healthy"
      return 0
    fi
    attempt=$((attempt + 1))
    sleep 5
  done

  echo "❌ Timed out waiting for services to become healthy:"
  $COMPOSE ps "${services[@]}"
  return 1
}

# One health probe per native service, against the host ports the units bind.
# The worker has no port, so it is probed by unit state alone.
native_probe() {
  case "$1" in
    dashboard)     curl -fsSL -o /dev/null --max-time 5 "http://127.0.0.1:4860/" ;;
    mcp-server)    curl -fsS -o /dev/null --max-time 5 -H "X-API-Key: ${RENKONOS_API_KEY:-}" "http://127.0.0.1:${RENKONOS_PORT:-4861}/" ;;
    web-extractor) curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:4862/health" ;;
    *)             systemctl --user is-active --quiet "renkonos-$1.service" ;;
  esac 2>/dev/null
}

wait_native_healthy() {
  local services=("$@")
  local attempt=0
  local max_attempts=24 # 24 * 5s = 2 minutes

  echo "🩺 Waiting for native services to answer: ${services[*]}"
  while (( attempt < max_attempts )); do
    local failed=()
    local svc
    for svc in "${services[@]}"; do
      if ! systemctl --user is-active --quiet "renkonos-$svc.service" || ! native_probe "$svc"; then
        failed+=("$svc")
      fi
    done

    if (( ${#failed[@]} == 0 )); then
      echo "✓ All services healthy"
      return 0
    fi
    attempt=$((attempt + 1))
    sleep 5
  done

  echo "❌ Timed out waiting for: ${failed[*]}"
  for svc in "${failed[@]}"; do
    journalctl --user -u "renkonos-$svc.service" -n 20 --no-pager || true
  done
  return 1
}

# Bun's isolated store (node_modules/.bun) never evicts superseded variants,
# and an incremental install can leave a peer-resolved package (seen:
# next-themes) linked to an old React while react-dom moved on — SSR then dies
# with `ReactSharedInternals.H` null. So reinstall from scratch whenever
# bun.lock changed since the last install; the stamp makes the no-op deploy
# path stay incremental and fast.
LOCK_STAMP="node_modules/.renkonos-lock.sha256"

install_native_deps() {
  local lock_sha
  lock_sha=$(sha256sum bun.lock | cut -d' ' -f1)
  if [[ ! -f "$LOCK_STAMP" || "$(cat "$LOCK_STAMP")" != "$lock_sha" ]]; then
    echo "📦 bun.lock changed — clean install (wiping node_modules)..."
    find . -name node_modules -type d -prune -not -path './.git/*' -exec rm -rf {} +
  else
    echo "📦 Installing dependencies (lockfile unchanged)..."
  fi
  bun install --frozen-lockfile
  echo "$lock_sha" >"$LOCK_STAMP"
}

# Abort before building/restarting if the store holds more than one React or
# react-dom: two copies means two dispatchers, and hooks break at render time.
assert_single_react() {
  local pkg count
  for pkg in react react-dom; do
    count=$(find node_modules/.bun -maxdepth 1 -name "$pkg@*" | wc -l)
    if [[ "$count" -ne 1 ]]; then
      echo "❌ Expected exactly one $pkg in node_modules/.bun, found $count:"
      find node_modules/.bun -maxdepth 1 -name "$pkg@*" -printf '   %f\n'
      echo "   Running services were not touched. Fix: rm $LOCK_STAMP and redeploy."
      return 1
    fi
  done
}

# Native counterpart of deploy(): no image, so no Dagger and no container
# recreate. The checkout is the runtime, so a deploy is install + build +
# migrate + restart. The dashboard's dist/ is rebuilt in place, so clients
# holding the previous build's asset hashes 404 until their next reload.
deploy_native() {
  local services=("$@")
  if [[ ${#services[@]} -eq 0 ]]; then
    services=("${APP_SERVICES[@]}")
  else
    check_app_services "${services[@]}"
  fi

  install_native_deps
  assert_single_react

  if [[ " ${services[*]} " =~ " dashboard " ]]; then
    echo "🔨 Building dashboard..."
    bun run --filter @renkonos/dashboard build
  fi

  echo "🗄  Running migrations..."
  native_services migrate
  echo "✓ Migrations complete"

  echo "🚀 Restarting native services: ${services[*]}"
  native_services install --no-build "${services[@]}"

  wait_native_healthy "${services[@]}"

  echo "📊 Status:"
  native_services status
}

# Build, migrate, recreate the app-image services, and confirm they're
# healthy. Leaves postgres/reranker/ollama/sidecars untouched.
# With no args, recreates all of APP_SERVICES; pass one or more names (e.g.
# `deploy dashboard`) to scope the recreate+health-check to just those,
# leaving the other app-image containers running untouched.
deploy() {
  check_env
  if is_native; then
    deploy_native "$@"
    return
  fi
  build

  echo "🗄  Running migrations..."
  $COMPOSE up --exit-code-from migrate migrate
  echo "✓ Migrations complete"

  local services=("$@")
  if [[ ${#services[@]} -eq 0 ]]; then
    services=("${APP_SERVICES[@]}")
  else
    check_app_services "${services[@]}"
  fi

  echo "🚀 Recreating app services: ${services[*]}"
  $COMPOSE up -d --no-deps "${services[@]}"

  wait_healthy "${services[@]}"

  echo "📊 Status:"
  $COMPOSE ps "${services[@]}"
}

# Start production stack
up() {
  check_env
  echo "🚀 Starting RenkonOS production stack..."
  if is_native; then
    $COMPOSE up -d $(infra_services)
    native_services install --no-build
  else
    $COMPOSE up -d
  fi
  echo "✓ Stack started. Access dashboard at http://localhost:4860"
}

# Stop production stack
down() {
  echo "🛑 Stopping RenkonOS production stack..."
  if is_native; then
    native_services uninstall || true
  fi
  $COMPOSE down
  echo "✓ Stack stopped"
}

# View logs
logs() {
  check_env
  SVC="${1:-}"
  if is_native && [[ " ${APP_SERVICES[*]} " =~ " $SVC " ]]; then
    journalctl --user -u "renkonos-$SVC.service" -f
  elif [[ -n "$SVC" ]]; then
    $COMPOSE logs -f "$SVC"
  else
    $COMPOSE logs -f
  fi
}

# Build and push to registry (requires REGISTRY env var)
push() {
  local TAG="${1:-latest}"
  local REGISTRY="${REGISTRY:-}"
  
  if [[ -z "$REGISTRY" ]]; then
    echo "❌ Set REGISTRY env var (e.g., docker.io/myorg or ghcr.io/myorg)"
    exit 1
  fi
  
  local IMAGE="$REGISTRY/renkonos-app:$TAG"
  local git_sha
  git_sha="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
  echo "🔨 Building $IMAGE (commit $git_sha) via Dagger..."
  dagger call -m ./dagger prod-image --source=. --git-sha="$git_sha" \
    export-image --name="$IMAGE"
  docker push "$IMAGE"
  echo "✓ Pushed $IMAGE"
}

# Dump the database (custom format, restorable with pg_restore). Dumps to a
# .partial file first — a file existing is not proof it's restorable, since a
# mid-dump failure still leaves a truncated archive behind via the shell
# redirect that created it. Only promoted to the real name once pg_restore
# --list proves the archive readable and it clears a minimum size floor.
backup() {
  check_env
  local DIR="${1:-$DEFAULT_BACKUP_DIR}"
  mkdir -p "$DIR"
  # A database dump is as sensitive as .env.prod — it contains the api_keys and
  # auth tables. Same rule as that file: never world-readable, group docker so
  # both a human and the systemd user (User=renkonos Group=docker) can work
  # with it. setgid keeps that group on whatever either of them writes here.
  chmod 2770 "$DIR" 2>/dev/null || true
  local OUT="$DIR/renkonos-$(date -u +%Y%m%dT%H%M%SZ).dump"
  local PARTIAL="$OUT.partial"
  local MIN_BYTES="${RENKONOS_BACKUP_MIN_BYTES:-100000}"
  # renkonos-backup.service sets this to "renkonos-backup.service" — the same
  # key its OnFailure=renkonos-alert@%n.service falls back to — so a failure
  # this function already paged on gets throttled (state file already fresh)
  # rather than double-paged by systemd's catch-all. One mechanism wins per
  # failure: this call for anything the script itself detects, OnFailure only
  # for what kills the script outright before this runs (OOM, SIGKILL, etc).
  local ALERT_KEY="${RENKONOS_ALERT_KEY:-backup}"

  backup_fail() {
    rm -f "$PARTIAL"
    echo "❌ $1"
    "$SCRIPT_DIR/notify.sh" "$ALERT_KEY" alert "$1" || true
    exit 1
  }

  echo "💾 Dumping postgres to $PARTIAL..."
  if ! $COMPOSE exec -T postgres pg_dump -U postgres -Fc postgres > "$PARTIAL"; then
    backup_fail "pg_dump failed writing $OUT"
  fi

  # Validate via the container's own pg_restore (stdin) rather than requiring
  # a postgresql-client on the host — no new runtime host dependency.
  if ! $COMPOSE exec -T postgres pg_restore --list < "$PARTIAL" > /dev/null 2>&1; then
    backup_fail "dump failed pg_restore --list validation: $OUT"
  fi

  local size
  size=$(stat -f%z "$PARTIAL" 2>/dev/null || stat -c%s "$PARTIAL" 2>/dev/null || echo 0)
  if (( size < MIN_BYTES )); then
    backup_fail "dump too small ($size bytes < $MIN_BYTES) — likely empty DB or auth failure: $OUT"
  fi

  mv "$PARTIAL" "$OUT"
  chmod 640 "$OUT"
  echo "✓ Backup written: $OUT ($size bytes)"
  # Clears the throttle state a previous failure left behind — otherwise no
  # recovery is ever announced and a retry within REPEAT_SEC is swallowed.
  "$SCRIPT_DIR/notify.sh" "$ALERT_KEY" recover "backup ok: $OUT ($size bytes)" || true

  # Retention: drop dumps older than RENKONOS_BACKUP_RETENTION_DAYS, but
  # always keep the newest 3 regardless of age.
  local retention_days="${RENKONOS_BACKUP_RETENTION_DAYS:-14}"
  local keep=3
  local -a dumps=()
  # Filenames are our own renkonos-<timestamp>.dump, never contain
  # whitespace/globs, so ls -t (sort by mtime) is safe here. Read loop instead
  # of mapfile — macOS ships bash 3.2, which lacks the mapfile builtin.
  # shellcheck disable=SC2012
  while IFS= read -r f; do
    dumps+=("$f")
  done < <(ls -1t "$DIR"/renkonos-*.dump 2>/dev/null | tail -n +$((keep + 1)))
  for f in "${dumps[@]}"; do
    if [[ -n "$(find "$f" -mtime "+$retention_days" 2>/dev/null)" ]]; then
      rm -f "$f"
      echo "🧹 Removed old backup: $f"
    fi
  done
}

# Restore a dump into a throwaway, unpublished container and sanity-check it
# actually contains data — a backup nobody has ever restored is a hope, not a
# backup. Defaults to the newest dump in ./backups; pass a dir or a file.
restore-check() {
  # Same key-matching trick as backup(): renkonos-restore-check.service sets
  # this to "renkonos-restore-check.service" so its own OnFailure= (same key,
  # via %n) is throttled away when this function already paged.
  local ALERT_KEY="${RENKONOS_ALERT_KEY:-restore-check}"
  local target="${1:-$DEFAULT_BACKUP_DIR}"
  local dump
  if [[ -d "$target" ]]; then
    # shellcheck disable=SC2012
    dump=$(ls -1t "$target"/renkonos-*.dump 2>/dev/null | head -n1)
    if [[ -z "$dump" ]]; then
      echo "❌ No renkonos-*.dump found in $target"
      "$SCRIPT_DIR/notify.sh" "$ALERT_KEY" alert "no dump found in $target" || true
      exit 1
    fi
  else
    dump="$target"
  fi

  local name="renkonos-restore-test"
  local volume="renkonos-restore-test-vol"

  # Always tear the throwaway container and volume down, success or failure,
  # so a failed run never leaks either. Globals rather than locals because the
  # trap fires after this function's frame — and its locals — are gone.
  RESTORE_TEST_NAME="$name"
  RESTORE_TEST_VOLUME="$volume"

  # EXIT alone is not enough: bash does not run an EXIT trap when killed by a
  # signal, so a SIGTERM — systemd stopping the unit during a shutdown, say —
  # leaked both the container and the volume. The next run then died with a
  # name conflict (exit 125), and a leaked volume is worse than a leaked
  # container: postgres skips initdb on a non-empty data directory, so the
  # drill would restore over stale data and could pass without proving
  # anything. Handling INT/TERM keeps the cleanup honest; re-exiting from the
  # handler also runs the EXIT trap, and both commands are idempotent.
  restore_test_cleanup() {
    docker rm -f "$RESTORE_TEST_NAME" >/dev/null 2>&1 || true
    docker volume rm "$RESTORE_TEST_VOLUME" >/dev/null 2>&1 || true
  }
  trap restore_test_cleanup EXIT
  trap 'restore_test_cleanup; exit 130' INT
  trap 'restore_test_cleanup; exit 143' TERM

  restore_check_fail() {
    echo "❌ restore-check: $1"
    "$SCRIPT_DIR/notify.sh" "$ALERT_KEY" alert "$1" || true
    exit 1
  }

  echo "🧪 Restore-checking $dump..."
  docker volume create "$volume" >/dev/null
  docker run -d --rm --name "$name" \
    -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres \
    -v "$volume:/var/lib/postgresql/data" \
    pgvector/pgvector:pg17 >/dev/null

  # Probe over TCP, not the default unix socket. On a fresh volume the
  # postgres entrypoint starts a *temporary* socket-only server to run initdb,
  # then shuts it down and starts the real one. `pg_isready` with no -h
  # succeeds against that temporary server, so the wait returned early and
  # pg_restore ran straight into "the database system is shutting down" —
  # every single run, since the volume is created fresh each time. The
  # temporary server has listen_addresses='' so TCP only answers once the real
  # server is up, which is the condition we actually mean.
  local attempt=0
  until docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do
    attempt=$((attempt + 1))
    if (( attempt >= 60 )); then
      restore_check_fail "postgres in $name never became ready"
    fi
    sleep 1
  done

  if ! docker exec -i "$name" pg_restore -U postgres --no-owner -d postgres < "$dump"; then
    restore_check_fail "pg_restore into $name failed (dump: $dump)"
  fi

  local artifacts chunks vector_ext
  artifacts=$(docker exec "$name" psql -U postgres -d postgres -tAc "select count(*) from artifacts" 2>/dev/null || echo "")
  chunks=$(docker exec "$name" psql -U postgres -d postgres -tAc "select count(*) from chunks" 2>/dev/null || echo "")
  vector_ext=$(docker exec "$name" psql -U postgres -d postgres -tAc "select count(*) from pg_extension where extname='vector'" 2>/dev/null || echo "")

  if [[ -z "$artifacts" || "$artifacts" -eq 0 ]]; then
    restore_check_fail "artifacts table is empty or unreadable after restore"
  fi
  if [[ -z "$chunks" || "$chunks" -eq 0 ]]; then
    restore_check_fail "chunks table is empty or unreadable after restore"
  fi
  if [[ "$vector_ext" != "1" ]]; then
    restore_check_fail "vector extension not present after restore"
  fi

  echo "✓ restore-check OK: $dump (artifacts=$artifacts chunks=$chunks vector_ext=$vector_ext)"
  "$SCRIPT_DIR/notify.sh" "$ALERT_KEY" recover "restore-check ok: $dump" || true
}

# Reclaim disk: dangling images (from `build`() re-pointing the same tag every
# deploy, orphaning the previous image) plus Dagger's own build-cache volume,
# which is invisible to `docker image prune`/`docker system prune` entirely.
# Never `docker system prune -a`: both prod compose files profile-gate
# services that are legitimately stopped (iac/docker-compose.prod.yml gates
# reranker/extraction/resolution/stt/tts; the GPU file gates ollama/tts), and
# `-a` removes images referenced only by stopped containers — that would
# force a multi-GB re-pull of the torch sidecars on the next `up`. No success
# page here: a prune failure isn't urgent enough to warrant a second alert
# mechanism, the unit's OnFailure= covers it.
prune() {
  local until_hours="${RENKONOS_PRUNE_UNTIL_HOURS:-168}"
  echo "🧹 Pruning dangling images older than ${until_hours}h..."
  docker image prune -f --filter "until=${until_hours}h"

  # The Dagger engine's build cache lives in its own volume and is invisible to
  # the image prune above — on a host that deploys often it outgrows the images.
  # --use-default-policy honours the engine's configured GC policy; a bare prune
  # ignores it. Non-fatal: this spins up the engine, and a transient startup
  # failure shouldn't page the operator weekly over a partial reclaim.
  if command -v dagger >/dev/null 2>&1; then
    echo "🧹 Pruning Dagger engine build cache..."
    dagger core engine local-cache prune --use-default-policy ||
      echo "⚠️  Dagger cache prune failed (engine unreachable?) — images were still pruned."
  else
    echo "ℹ️  dagger not on PATH — skipping engine build-cache prune."
  fi
}

# Show status
status() {
  check_env
  echo "📊 RenkonOS production status:"
  $COMPOSE ps
  if is_native; then
    native_services status
  fi
}

# Foreground `up` for iac/systemd/renkonos.service (Type=simple, so no -d). Under
# the native runtime only the infra containers are managed here — the app
# services are their own user units and must not also start as containers.
serve() {
  check_env
  if is_native; then
    exec $COMPOSE up --no-build $(infra_services)
  fi
  exec $COMPOSE up --no-build
}

case "${1:-help}" in
  build)  build ;;
  build-sidecars) build_sidecars ;;
  deploy) shift; deploy "$@" ;;
  up)     up ;;
  down)   down ;;
  logs)   logs "${2:-}" ;;
  push)   push "${2:-latest}" ;;
  backup) backup "${2:-}" ;;
  restore-check) restore-check "${2:-}" ;;
  prune)  prune ;;
  status) status ;;
  serve)  serve ;;
  *)      echo "Usage: $0 {build|build-sidecars|deploy|up|down|logs|push|backup|restore-check|prune|status|serve}"; exit 1 ;;
esac
