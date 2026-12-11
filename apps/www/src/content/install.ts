/** Ways to start the stack; shared by the install page and llms.txt. */
export type InstallMethod = {
  id: string;
  label: string;
  summary: string;
  command: string;
  note: string;
};

/** The private image an access grant can pull; pin it to a release tag. */
export const REGISTRY_IMAGE = "ghcr.io/renkonos/renkonos:v0.1.0";

export const COMPOSE_FILE = "docker-compose.dist.yml";
export const ENV_TEMPLATE = ".env.docker.example";

export const INSTALL_METHODS: readonly InstallMethod[] = [
  {
    id: "docker-dist",
    label: "Docker Compose",
    summary: `Runs the prebuilt image from a private registry. Access comes with a registry token, ${COMPOSE_FILE} and ${ENV_TEMPLATE}. Migrations run before services start.`,
    command: `docker login ghcr.io   # with the registry token from your access grant
cp ${ENV_TEMPLATE} .env
# Set RENKONOS_API_KEY, WEB_EXTRACTOR_TOKEN, and inference settings.

export RENKONOS_IMAGE=${REGISTRY_IMAGE}
docker compose -f ${COMPOSE_FILE} up -d`,
    note: "Requires Docker Compose v2 and registry access.",
  },
];
