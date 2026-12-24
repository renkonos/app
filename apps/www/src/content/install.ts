/** Ways to start the stack; shared by the install page and llms.txt. */
export type InstallMethod = {
  id: string;
  label: string;
  summary: string;
  command: string;
  note: string;
  /** Show the inference step; the source wizard asks for it itself. */
  inference: boolean;
  /** Health checks once the stack is up. */
  verify: string;
};

/** Public prebuilt image on GHCR; pin to a version tag such as `0.3.1` in production. */
export const REGISTRY_IMAGE = "ghcr.io/renkonos/app:latest";

export const COMPOSE_FILE = "docker-compose.dist.yml";
export const ENV_TEMPLATE = ".env.docker.example";

export type ComposeService = {
  service: string;
  state: "Healthy" | "Exited" | "Started";
};

/** What `docker compose up -d` reports for the stack; `migrate` runs once. */
export const COMPOSE_RUN: readonly ComposeService[] = [
  { service: "postgres", state: "Healthy" },
  { service: "migrate", state: "Exited" },
  { service: "web-extractor", state: "Healthy" },
  { service: "ingestion-worker", state: "Started" },
  { service: "mcp-server", state: "Started" },
  { service: "dashboard", state: "Started" },
];

export const INSTALL_METHODS: readonly InstallMethod[] = [
  {
    id: "docker-dist",
    label: "Docker Compose",
    summary: `Clones the repository and starts the prebuilt stack with ${COMPOSE_FILE} and ${ENV_TEMPLATE}. Migrations run before services start.`,
    command: `git clone https://github.com/renkonos/app.git renkonos && cd renkonos
cp ${ENV_TEMPLATE} .env
# Replace every change-me value (openssl rand -hex 32), then set inference.

docker compose -f ${COMPOSE_FILE} up -d`,
    note: "Open source under Apache-2.0. Requires Docker Compose v2.",
    inference: true,
    verify: `# Check running containers and migration completion
docker compose -f ${COMPOSE_FILE} ps

# Verify the dashboard; it redirects to setup or sign-in (expect 200)
curl -sL -o /dev/null -w '%{http_code}\\n' http://localhost:4860/

# Verify the MCP server accepts your key (expect 200; a wrong key gives 401)
curl -s -o /dev/null -w '%{http_code}\\n' -H "X-API-Key: <RENKONOS_API_KEY>" http://localhost:4861/`,
  },
  {
    id: "source",
    label: "From source",
    summary:
      "Runs the apps natively on Bun as background services (macOS LaunchAgents or Linux systemd --user), with Postgres in Docker. The setup wizard asks for inference, starts Postgres, installs the services, and links the renkonos command.",
    command: `git clone https://github.com/renkonos/app.git renkonos && cd renkonos
bun install
just init

# From any directory afterwards:
renkonos update     # pull and deploy what changed`,
    note: "Requires Bun, Docker, and just. The renkonos command lives in ~/.bun/bin.",
    inference: false,
    verify: `# Environment, Postgres, models, and services in one report
renkonos doctor

# Service state, then open the dashboard
renkonos install status
renkonos dashboard`,
  },
];
