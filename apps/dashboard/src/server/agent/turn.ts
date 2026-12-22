import {
  err,
  isErr,
  map,
  match,
  ok,
  ResultAsync,
  unwrapOr,
} from "@onrails/result";
import { logger, type Settings } from "@renkonos/core";
import type { LlmModelRepository } from "@renkonos/storage";
import {
  type AgentCatalogDefault,
  type AgentModelError,
  resolveAgentModel,
  resolveAgentModelDescriptor,
  resolveCompletionProvider,
} from "./model";
import { getDashboardServices } from "./services";
import { prepareAgentTurnContext } from "./turn-context";
import { persistAgentTurnStart } from "./turn-persistence";
import { streamAgentTurn } from "./turn-stream";
import type {
  AgentTurnDeps,
  AgentTurnError,
  RunAgentTurnOptions,
} from "./turn-types";

export type { TurnOutcome } from "./turn-outcome";
export { TURN_CANCELED_ERROR, toMessageUsage } from "./turn-outcome";
/**
 * `turn.ts` is the module's entry point: `runAgentTurn` plus the surface the
 * route, the eval driver and the specs consume. The pieces live in siblings —
 * `turn-types`, `turn-context`, `turn-stream`, `turn-outcome`,
 * `turn-approval`, `turn-accumulator`, `turn-trace` — and are re-exported here so callers keep
 * a single import site.
 */
export type {
  AgentTurnContext,
  AgentTurnDeps,
  AgentTurnError,
  RunAgentTurnOptions,
  TurnNotPersistedError,
  TurnRow,
} from "./turn-types";

/**
 * Runs a single chat turn for the agentic RAG loop: prepares the context,
 * writes the rows the answer lands in, and starts the stream, which saves the
 * outcome itself (see `streamAgentTurn`). Nothing is persisted per token.
 *
 * The caller owns the HTTP response. An `Err` carries a structured error for
 * the JSON envelope.
 *
 * Approvals pause the run: the stream ends with an interrupt for each call,
 * the row stays `awaiting_approval` so a refresh can rebuild the card, and the
 * client's next request carries the answers in `resume`.
 */
export async function runAgentTurn(
  opts: RunAgentTurnOptions,
  deps?: AgentTurnDeps,
) {
  const resolved = deps
    ? ok<AgentTurnDeps, AgentModelError>(deps)
    : await resolveAgentTurnDeps();
  if (isErr(resolved)) return err<never, AgentTurnError>(resolved.error);
  const ctx = await prepareAgentTurnContext(opts, resolved.value);
  // Nothing streams until the row the stream finalizes into exists.
  const persisted = await persistAgentTurnStart(ctx);
  return isErr(persisted)
    ? err<never, AgentTurnError>(persisted.error)
    : ok({ stream: streamAgentTurn(ctx) });
}

/**
 * Production-only dependency resolution: cached service graph + best-effort
 * catalog default + model adapter. Tests bypass this entirely by
 * passing a full `AgentTurnDeps` bundle to `runAgentTurn`. Infra defects
 * (service-graph init failure) still reject/throw — only the expected
 * "no completion model" state travels the error track.
 */
function resolveAgentTurnDeps(): ResultAsync<AgentTurnDeps, AgentModelError> {
  return ResultAsync.defer(async () => {
    const services = await getDashboardServices();
    const catalogDefault = await fetchAgentCatalogDefault(
      services.llmModelRepo,
      services.settings,
    );
    const descriptor = resolveAgentModelDescriptor(
      services.settings,
      catalogDefault,
    );
    return map(
      resolveAgentModel(services.settings, catalogDefault),
      (model): AgentTurnDeps => ({
        settings: services.settings,
        toolServices: services.toolServices,
        conversationRepo: services.conversationRepo,
        model,
        llmModelRepo: services.llmModelRepo,
        queryTraceRepo: services.queryTraceRepo,
        modelDescriptor: unwrapOr(descriptor, undefined),
      }),
    );
  });
}

/**
 * Best-effort fetch of the catalog default for the active completion
 * provider. Failure is non-fatal: `resolveAgentModel` will fall back to
 * settings.json pins, and only error when neither is configured.
 */
async function fetchAgentCatalogDefault(
  llmModelRepo: LlmModelRepository,
  settings: Settings,
): Promise<AgentCatalogDefault | undefined> {
  const provider = resolveCompletionProvider(settings);
  const result = await llmModelRepo.getDefault(provider, "completion");
  return match(
    result,
    (row) =>
      row
        ? {
            provider: row.provider,
            modelId: row.modelId,
            toolCalling: row.toolCalling,
          }
        : undefined,
    (error) => {
      logger.warn(
        { err: error.message },
        "agent.turn: catalog default lookup failed; falling back to settings",
      );
      return undefined;
    },
  );
}
