import { GITHUB_REPO_URL } from "./cta";
import { COMPOSE_FILE, ENV_TEMPLATE, REGISTRY_IMAGE } from "./install";
import { MCP_URL } from "./mcp-clients";

/**
 * Pasted into a coding agent, which clones RenkonOS, starts the Docker Compose
 * stack, and wires itself up over MCP.
 */
export const AGENT_SETUP_PROMPT = `Set up RenkonOS on this machine and connect yourself to it over MCP.
RenkonOS is open-source (Apache-2.0) self-hosted memory for AI agents: a knowledge graph and hybrid search on Postgres 17 + pgvector, served over MCP.

1. Check that Docker (with the daemon running) and Docker Compose v2 are installed. Ask me before installing anything.
2. Ask me where to clone ${GITHUB_REPO_URL} (or which existing checkout to use), and work there.
3. Copy \`${ENV_TEMPLATE}\` to \`.env\` and set POSTGRES_PASSWORD, RENKONOS_API_KEY, WEB_EXTRACTOR_TOKEN, and RENKONOS_AUTH_SECRET to fresh random values (\`openssl rand -hex 32\`). Never print, log, or commit \`.env\`.
4. Ask me which models to use:
   - Fully local (Ollama on this machine): check Ollama is running at http://localhost:11434, then \`ollama pull bge-m3:latest\` and \`ollama pull gemma4:12b\`. Do not use \`gemma4:e4b\` for chat: it cannot call tools. Leave RENKONOS_OLLAMA_HOST at http://host.docker.internal:11434. On Linux, Ollama must listen on all interfaces (OLLAMA_HOST=0.0.0.0) or the containers cannot reach it.
   - OpenRouter: ask me for the API key, then set RENKONOS_INFERENCE_PROVIDER=openrouter and RENKONOS_OPENROUTER_API_KEY in \`.env\`.
5. Run \`RENKONOS_IMAGE=${REGISTRY_IMAGE} docker compose -f ${COMPOSE_FILE} up -d\`. Check \`docker compose -f ${COMPOSE_FILE} ps\` until \`migrate\` has exited 0 and \`mcp-server\` is running.
6. Add RenkonOS to your MCP config as a Streamable HTTP server named "renkonos": url ${MCP_URL}, with header X-API-Key set to RENKONOS_API_KEY from \`.env\`. Copy the value into the config without echoing it.
7. Tell me to restart you or reload MCP servers. Once the renkonos tools appear, call \`health_check\` and report what it says.`;
