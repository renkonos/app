import { useState } from "react";
import { INSTALL_METHODS } from "../content/install";
import { CopyButton } from "./copy-button";

type InferenceOption = {
  id: string;
  label: string;
  summary: string;
  snippet: string;
};

const INFERENCE_OPTIONS: readonly InferenceOption[] = [
  {
    id: "host-ollama",
    label: "Host Ollama",
    summary:
      "Default local-first mode. Containers reach your host Ollama via host.docker.internal:11434.",
    snippet: `ollama pull bge-m3:latest
# Ensure RENKONOS_OLLAMA_HOST=http://host.docker.internal:11434 in .env`,
  },
  {
    id: "container-ollama",
    label: "Container Ollama",
    summary:
      "Run Ollama alongside the stack using the built-in Compose profile.",
    snippet: `docker compose -f docker-compose.dist.yml --profile ollama up -d
# Set RENKONOS_OLLAMA_HOST=http://ollama:11434 in .env`,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    summary:
      "Use hosted models for completions/extraction while keeping storage local in Postgres.",
    snippet: `RENKONOS_INFERENCE_PROVIDER=openrouter
RENKONOS_OPENROUTER_API_KEY=sk-or-...`,
  },
];

const VERIFY_SCRIPT = `# Check running containers and migration completion
docker compose -f docker-compose.dist.yml ps

# Verify dashboard HTTP status (expect 200)
curl -s -o /dev/null -w '%{http_code}\\n' http://localhost:4860/

# Verify authenticated MCP endpoint
curl -s -H "X-API-Key: $RENKONOS_API_KEY" http://localhost:4861/mcp`;

export const InstallTabs = () => {
  const [methodId, setMethodId] = useState<string>(INSTALL_METHODS[0].id);
  const [inferenceId, setInferenceId] = useState<string>(
    INFERENCE_OPTIONS[0].id,
  );

  const method =
    INSTALL_METHODS.find((item) => item.id === methodId) ?? INSTALL_METHODS[0];
  const inference =
    INFERENCE_OPTIONS.find((item) => item.id === inferenceId) ??
    INFERENCE_OPTIONS[0];

  return (
    <div className="flex flex-col gap-10">
      {/* Step 1: Stack install */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
            01 · Start the stack
          </p>
          {INSTALL_METHODS.length > 1 ? (
            <div className="flex flex-wrap gap-1 rounded-lg border border-border/60 bg-muted/30 p-1">
              {INSTALL_METHODS.map((item) => {
                const active = item.id === method.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMethodId(item.id)}
                    aria-pressed={active}
                    className={`rounded-sm px-2.5 py-1 font-mono text-xs transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="font-mono text-xs text-muted-foreground">
              {method.label}
            </p>
          )}
        </div>

        <p className="text-sm text-muted-foreground">{method.summary}</p>

        <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
          <div className="flex items-center justify-between border-b border-border/50 bg-background/60 px-4 py-2">
            <span className="font-mono text-[11px] text-muted-foreground">
              shell
            </span>
            <CopyButton value={method.command} />
          </div>
          <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-foreground">
            <code>{method.command}</code>
          </pre>
        </div>

        <p className="font-mono text-[11px] text-muted-foreground">
          {method.note}
        </p>
      </section>

      {/* Step 2: Inference */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
            02 · Configure inference
          </p>
          <div className="flex flex-wrap gap-1 rounded-lg border border-border/60 bg-muted/30 p-1">
            {INFERENCE_OPTIONS.map((item) => {
              const active = item.id === inference.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setInferenceId(item.id)}
                  aria-pressed={active}
                  className={`rounded-sm px-2.5 py-1 font-mono text-xs transition-colors ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <p className="text-sm text-muted-foreground">{inference.summary}</p>

        <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
          <div className="flex items-center justify-between border-b border-border/50 bg-background/60 px-4 py-2">
            <span className="font-mono text-[11px] text-muted-foreground">
              .env / shell
            </span>
            <CopyButton value={inference.snippet} />
          </div>
          <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-foreground">
            <code>{inference.snippet}</code>
          </pre>
        </div>
      </section>

      {/* Step 3: Verify */}
      <section className="flex flex-col gap-3">
        <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
          03 · Verify health
        </p>
        <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
          <div className="flex items-center justify-between border-b border-border/50 bg-background/60 px-4 py-2">
            <span className="font-mono text-[11px] text-muted-foreground">
              health checks
            </span>
            <CopyButton value={VERIFY_SCRIPT} />
          </div>
          <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-foreground">
            <code>{VERIFY_SCRIPT}</code>
          </pre>
        </div>
      </section>
    </div>
  );
};
