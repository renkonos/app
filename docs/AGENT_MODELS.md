# Agent Model Recommendations

The dashboard chat agent (see `apps/dashboard/src/server/agent/`) drives an
agentic RAG loop on top of [TanStack AI](https://tanstack.com/ai). Tool reliability — i.e. the
model's ability to consistently emit valid JSON tool calls — varies sharply
between models. This document tracks which models are known to work well, which
are known to fail, and how to override the default per environment.

## How the agent picks a model

Resolution happens in
[`apps/dashboard/src/server/agent/model.ts`](../apps/dashboard/src/server/agent/model.ts):

1. **Provider** — `settings.inference.completionProvider` if set, otherwise
   `settings.inference.provider`.
2. **Model id** — first match wins:
   - `settings.agent.completionModel` (explicit agent override; recommended).
   - `settings.inference.<provider>.completionModel`.
   - The `llm_models` catalog default for the provider.
   - `"claude-cli"` only: `haiku`.
   - None: chat fails with `no_completion_model`.

There is no hardcoded model id. On first boot with an empty catalog,
`seedLlmCatalogIfEmpty` (`packages/inference/catalog-bootstrap.ts`) discovers
the provider's models and marks the first tool-calling model, sorted by model
id, as the default. That pick depends on what happens to be installed, so pin
`agent.completionModel` in `settings.json`.

If the resolved model id appears in `KNOWN_BAD_TOOL_CALLING_MODELS`, the agent
logs a `warn` at boot time and continues. We never fail boot — there may be a
deliberate reason for the choice.

## Claude on your subscription

With `"claude-cli"` as the completion provider, the chat agent runs on the
local `claude` binary and its logged-in account, not on a metered API key.
Setup and billing modes: [`INSTALL.md`](INSTALL.md).

- `claude` gets the RenkonOS tools of the turn and nothing else: no built-in
  tools, no user settings, hooks or slash commands, no saved session.
- It cannot pause for an approval. While `agent.confirmMutations` is on, the
  tools that change data are withheld, and the model is told which ones. Turn
  the setting off to let Claude use them without asking.
- `inference.claudeCli.completionModel` or `agent.completionModel` picks the
  model (`haiku`, `sonnet`, `opus` or a full id).

## Known bad (avoid for the agent)

| Model id                          | Why                                                                      |
| --------------------------------- | ------------------------------------------------------------------------ |
| `gemma4:e4b`                      | Fails to emit valid tool-call JSON; loops on `text-delta` instead.       |
| `mistralai/mistral-7b-instruct`   | Drops tool args silently; halves recall on `artifact_search`.            |

These models still work fine for **embeddings** and **non-streaming
extraction** via `InferenceProvider`. They are only flagged for the chat agent
path which depends on first-class tool calling.

## Recommended (Ollama, local)

In rough order of quality vs. footprint:

| Model id          | Notes                                                                  |
| ----------------- | ---------------------------------------------------------------------- |
| `qwen2.5:7b`      | Default. Best tool-calling reliability we've seen on a 7B local model. |
| `qwen2.5:14b`     | Better synthesis, requires ~16 GB VRAM.                                |
| `llama3.1:8b`     | Solid backup when Qwen pulls fail; slightly less reliable on tool args. |
| `mistral-nemo`    | Good tool-calling, larger memory footprint than llama3.1:8b.            |
| `gemma2:9b`+      | Acceptable from 9B upward; below 9B avoid for agent use.                |

To override locally, set in `RENKONOS_HOME/settings.json`:

```jsonc
{
  "agent": {
    "completionModel": "qwen2.5:14b"
  }
}
```

## Recommended (OpenRouter, hosted)

| Model id                              | Notes                                                  |
| ------------------------------------- | ------------------------------------------------------ |
| `openai/gpt-4o-mini`                  | Default. Cheap, fast, reliable tool calling.           |
| `anthropic/claude-3.5-haiku`          | Stronger reasoning on multi-step tool plans.           |
| `meta-llama/llama-3.1-8b-instruct`    | Open-weights option with reliable tool calling.        |
| `openai/gpt-4o`                       | Use when iteration cap (3) is too tight for a task.    |

OpenRouter API keys come from `settings.inference.openrouter.apiKey` (or the
legacy `settings.apiKey`). When the key is missing we log a `warn` at the
first chat request — tool calls will 401.

## Tuning the loop

The chat agent honours these `settings.agent` knobs:

- `maxIterations` — cap on the model calls in one turn. Default `10`.
  Bump for research-heavy tasks; lower for cheaper fast paths.
- `confirmMutations` — when `true` (default), every mutating tool
  (`artifact_ingest`, `graph_*` writes) routes through a UI approval prompt
  before executing. Set to `false` for trusted profiles.
- `completionModel` — see above; pin a tool-calling-capable model without
  changing the global default used by extraction.

## Adding a new model to the warning list

Edit `KNOWN_BAD_TOOL_CALLING_MODELS` in
[`apps/dashboard/src/server/agent/model.ts`](../apps/dashboard/src/server/agent/model.ts).
Keep the list short and document the failure mode here in the same PR.
