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

The catalog records whether a model can call tools. If it says that the
resolved default cannot, the agent logs a `warn` and the model badge in chat
turns red. The chat still runs: there may be a deliberate reason for the choice.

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

It still works for **non-streaming extraction** via `InferenceProvider`. Avoid it
only for the chat agent, which depends on tool calling.

## Recommended (Ollama, local)

From the smallest download to the largest. Ollama lists tool support for each:

| Model id                 | Notes                                                     |
| ------------------------ | --------------------------------------------------------- |
| `gemma4:12b`             | The model that [`INSTALL.md`](INSTALL.md) pulls. 8 GB.    |
| `gemma4:31b`             | The larger Gemma 4. 20 GB.                                |
| `qwen3.6:35b-a3b-q4_K_M` | Mixture of experts. Our evals use it for answers. 24 GB.  |

To override locally, set in `RENKONOS_HOME/settings.json`:

```jsonc
{
  "agent": {
    "completionModel": "gemma4:31b"
  }
}
```

## Recommended (OpenRouter, hosted)

OpenRouter lists tool support for each:

| Model id                      | Notes                                                          |
| ----------------------------- | -------------------------------------------------------------- |
| `anthropic/claude-haiku-5.5`  | Low cost, 1M context.                                          |
| `openai/gpt-6-luna`           | Low cost, 1M context.                                          |
| `google/gemma-4-26b-a4b-it`   | Open weights. The CLI also suggests it for graph extraction.   |
| `anthropic/claude-sonnet-5.6` | Costs more. For long tool plans that reach `maxIterations`.    |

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

## Flagging a model

The code has no list of bad models. Each catalog refresh sets the tool-calling
flag from what the provider reports. If a model reports tool support but fails
in practice, add it to the table under "Known bad" with the failure mode.
