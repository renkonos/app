import { ACCESS_PAGE } from "./access";
import { SITE_URL } from "./cta";
import { COMPOSE_FILE, ENV_TEMPLATE, REGISTRY_IMAGE } from "./install";
import { MCP_URL } from "./mcp-clients";

const ACCESS_URL = new URL(ACCESS_PAGE, SITE_URL).href;

/**
 * Pasted into a coding agent, which starts the private image and wires itself
 * up over MCP. The registry token never passes through the agent: the person
 * runs `docker login` themselves.
 */
export const AGENT_SETUP_PROMPT = `Set up RenkonOS on this machine and connect yourself to it over MCP.
RenkonOS is self-hosted memory for AI agents: a knowledge graph and hybrid search on Postgres 17 + pgvector, served over MCP.

It runs from a private image. Before anything else, ask me whether I have RenkonOS access: a registry token for ghcr.io, plus the \`${COMPOSE_FILE}\` and \`${ENV_TEMPLATE}\` files that came with it. If I don't, stop and send me to ${ACCESS_URL}.

1. Check that Docker (with the daemon running) and Docker Compose v2 are installed. Ask me before installing anything.
2. Ask me which folder holds \`${COMPOSE_FILE}\` and \`${ENV_TEMPLATE}\`, and work there.
3. Ask me to run \`docker login ghcr.io\` myself with my registry token. Never ask me to paste the token to you.
4. Copy \`${ENV_TEMPLATE}\` to \`.env\` and set RENKONOS_API_KEY and WEB_EXTRACTOR_TOKEN to fresh random values (\`openssl rand -hex 32\`). Never print, log or commit \`.env\`.
5. Ask me which models to use:
   - Fully local (Ollama on this machine): check Ollama is running at http://localhost:11434, then \`ollama pull bge-m3:latest\` and \`ollama pull qwen3:4b\`. Leave RENKONOS_OLLAMA_HOST at http://host.docker.internal:11434.
   - OpenRouter: ask me for the API key, then set RENKONOS_INFERENCE_PROVIDER=openrouter and RENKONOS_OPENROUTER_API_KEY in \`.env\`.
6. Run \`RENKONOS_IMAGE=${REGISTRY_IMAGE} docker compose -f ${COMPOSE_FILE} up -d\`. Check \`docker compose -f ${COMPOSE_FILE} ps\` until \`migrate\` has exited 0 and \`mcp-server\` is running.
7. Add RenkonOS to your MCP config as a Streamable HTTP server named "renkonos": url ${MCP_URL}, with header X-API-Key set to RENKONOS_API_KEY from \`.env\`. Copy the value into the config without echoing it.
8. Tell me to restart you or reload MCP servers. Once the renkonos tools appear, call \`health_check\` and report what it says.`;
