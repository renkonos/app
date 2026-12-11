/** Ways to start the stack; shared by the install page and llms.txt. */
export type InstallMethod = {
  id: string;
  label: string;
  summary: string;
  command: string;
  note: string;
};

/** Public prebuilt image on GHCR; pin to a `v*` tag in production. */
export const REGISTRY_IMAGE = "ghcr.io/renkonos/app:latest";

export const COMPOSE_FILE = "docker-compose.dist.yml";
export const ENV_TEMPLATE = ".env.docker.example";

export const INSTALL_METHODS: readonly InstallMethod[] = [
  {
    id: "docker-dist",
    label: "Docker Compose",
    summary: `Clones the repository and starts the prebuilt stack with ${COMPOSE_FILE} and ${ENV_TEMPLATE}. Migrations run before services start.`,
    command: `git clone https://github.com/renkonos/app.git renkonos && cd renkonos
cp ${ENV_TEMPLATE} .env
# Set POSTGRES_PASSWORD, RENKONOS_API_KEY, WEB_EXTRACTOR_TOKEN, and inference settings.

docker compose -f ${COMPOSE_FILE} up -d`,
    note: "Open source under Apache-2.0. Requires Docker Compose v2.",
  },
];
