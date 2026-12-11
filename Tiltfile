# RenkonOS — optional Tilt control plane over docker-compose.
#
# Prefer the lite path for dashboard work:
#   just dev-up && just dashboard
# Images still come from Dagger (`just build-app` / `just build-sidecar`).
#
#   tilt up / just tilt-up   containerized backends; UI + logs at http://localhost:10350
#   COMPOSE_PROFILES=container-dashboard tilt up   include the dashboard container
#   tilt down / just tilt-down
#   tilt trigger db:wipe     manually wipe and re-migrate the database
#
# The Compose-managed backends run in containers (see docker-compose.yml).
# Source edits are live-synced into the running containers (no rebuild); the
# Bun apps run under `bun --watch` and pick up changes immediately. The
# containerized dashboard is opt-in and serves its production build —
# re-trigger the resource to pick up source edits. A full rebuild happens only
# when dependency manifests change.
#
# Need dashboard HMR? Prefer `just dashboard`, or stop the `dashboard` resource
# first (it holds 4860), then `cd apps/dashboard && bun run dev`.

# Compose reads COMPOSE_PROFILES from .env natively, but Tilt shells out to
# `docker compose` with its own process env, which os.getenv() doesn't fold
# .env into. Parse it out and os.putenv() it so docker_compose() below sees
# the same profile-gated services (e.g. extraction-sidecar) that plain
# `docker compose up` would.
def _dotenv_compose_profiles():
    for line in str(read_file(".env", default="")).splitlines():
        line = line.strip()
        if line.startswith("COMPOSE_PROFILES="):
            return line.split("=", 1)[1].strip()
    return ""

if not os.getenv("COMPOSE_PROFILES", ""):
    _dotenv_profiles = _dotenv_compose_profiles()
    if _dotenv_profiles:
        os.putenv("COMPOSE_PROFILES", _dotenv_profiles)

docker_compose("./docker-compose.yml")

# Single shared image for all four Bun apps (dashboard opt-in). Tilt intercepts the
# `image: renkonos-app:latest` reference in docker-compose.yml and manages the build.
# Built via the Dagger module (dagger/) instead of the legacy Dockerfile path — see
# scripts/dagger-dev-build.sh. Fixes the class of bug where a new workspace
# package's manifest silently didn't make it into the image (bun's opaque
# "Workspace dependency not found").
custom_build(
    "renkonos-app",
    "./scripts/dagger-dev-build.sh",
    deps=["./apps", "./packages", "./package.json", "./bun.lock", "./dagger", "./.bun-version"],
    # Keep bulky build outputs out of the context and live_update watching.
    ignore=[
        "./node_modules",
        "./apps/dashboard/dist",
        "./.git",
        "./.tilt",
        # Python sidecar services are built by their own Dagger targets, never
        # COPY'd into this image, but their .venvs are gigabytes — was bloating every build's
        # context walk badly enough to cause "context canceled" failures.
        "./services",
    ],
    live_update=[
        # Sync source — bun --watch / Vite pick up changes immediately.
        sync("./apps", "/app/apps"),
        sync("./packages", "/app/packages"),
        # Reinstall deps in-place when manifests/lockfile change.
        run("cd /app && bun install", trigger=["./package.json", "./bun.lock"]),
    ],
)

# --- Resource grouping, ordering, quick-open links ---

dc_resource("postgres", labels=["infra"])
dc_resource("migrate", labels=["infra"], resource_deps=["postgres"])

dc_resource("ingestion-worker", labels=["apps"], resource_deps=["migrate"])

dc_resource(
    "web-extractor",
    labels=["apps"],
    resource_deps=["migrate"],
    links=[link("http://localhost:4862/health", "health")],
)

dc_resource(
    "mcp-server",
    labels=["apps"],
    resource_deps=["migrate"],
    links=[link("http://localhost:4861/mcp", "mcp")],
)

# Optional services live behind compose profiles. Register them (for labels +
# links) only when the profile is on — a static dc_resource() for a service
# whose profile is off errors at load time.
_profiles = os.getenv("COMPOSE_PROFILES", "")

if "container-dashboard" in _profiles.split(","):
    dc_resource(
        "dashboard",
        labels=["apps"],
        resource_deps=["migrate"],
        links=[link("http://localhost:4860", "dashboard")],
        trigger_mode=TRIGGER_MODE_MANUAL,
    )

# Python sidecars, built the same way as renkonos-app: one shared script
# (scripts/dagger-sidecar-build.sh), parameterized by the Dagger SidecarName
# enum member. Gated behind the same profile check as each sidecar's
# dc_resource() below — declaring a custom_build() for an image whose compose
# service is profile-disabled errors at load time.
def dagger_sidecar_build(image, enum_name, service_dir):
    custom_build(
        image,
        "./scripts/dagger-sidecar-build.sh " + enum_name,
        deps=["./services/" + service_dir, "./services/sidecar-common", "./dagger", "./.bun-version"],
        ignore=["**/.venv", "**/.mypy_cache", "**/.ruff_cache", "**/__pycache__"],
    )

_SIDECARS = [
    ("extraction", "renkonos-extraction-sidecar", "EXTRACTION", "extraction-sidecar"),
    ("resolution", "renkonos-resolution-sidecar", "RESOLUTION", "resolution-sidecar"),
    ("tts", "renkonos-tts-sidecar", "TTS", "tts-sidecar"),
    ("stt", "renkonos-stt-sidecar", "STT", "stt-sidecar"),
]

for _profile, _image, _enum_name, _service_dir in _SIDECARS:
    if _profile in _profiles:
        dagger_sidecar_build(_image, _enum_name, _service_dir)

if "ollama" in _profiles:
    dc_resource("ollama", labels=["sidecars"])

if "extraction" in _profiles:
    dc_resource(
        "extraction-sidecar",
        labels=["sidecars"],
        links=[link("http://localhost:8086/health", "health")],
    )

if "resolution" in _profiles:
    dc_resource(
        "resolution-sidecar",
        labels=["sidecars"],
        links=[link("http://localhost:8087/health", "health")],
    )

if "reranker" in _profiles:
    dc_resource("reranker", labels=["sidecars"])

if "tts" in _profiles:
    dc_resource(
        "tts-sidecar",
        labels=["sidecars"],
        links=[link("http://localhost:8088/health", "health")],
    )

if "stt" in _profiles:
    dc_resource(
        "stt-sidecar",
        labels=["sidecars"],
        links=[link("http://localhost:8089/health", "health")],
    )

if "searxng" in _profiles:
    dc_resource(
        "searxng",
        labels=["sidecars"],
        links=[link("http://localhost:8888", "search")],
    )

# Manual button in the Tilt UI: wipe all RenkonOS data and re-migrate.
local_resource(
    "db:wipe",
    cmd="docker compose run --rm migrate bun run packages/storage/scripts/wipe.ts",
    auto_init=False,
    trigger_mode=TRIGGER_MODE_MANUAL,
    labels=["tasks"],
)

# Manual button in Tilt UI: stop docker dashboard and start local Vite HMR devserver
local_resource(
    "dashboard:local",
    cmd="docker compose --profile container-dashboard stop dashboard && cd apps/dashboard && bun run dev",
    auto_init=False,
    trigger_mode=TRIGGER_MODE_MANUAL,
    labels=["tasks"],
)

local_resource(
    "dashboard:container",
    cmd="docker compose --profile container-dashboard up -d --no-build dashboard",
    auto_init=False,
    trigger_mode=TRIGGER_MODE_MANUAL,
    labels=["tasks"],
)

local_resource(
    "dashboard:stop",
    cmd="docker compose --profile container-dashboard stop dashboard",
    auto_init=False,
    trigger_mode=TRIGGER_MODE_MANUAL,
    labels=["tasks"],
)

# Manual button in Tilt UI: prune dangling images, stopped containers, and build cache
local_resource(
    "docker:prune",
    cmd="bun run docker:prune",
    auto_init=False,
    trigger_mode=TRIGGER_MODE_MANUAL,
    labels=["tasks"],
)
