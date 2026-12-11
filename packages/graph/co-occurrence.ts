import { logger, voidMark } from "@renkonos/core";
import { CoOccurrenceRepository, RelationRepository } from "@renkonos/storage";

type KeyedTask = (key: string) => Promise<void>;

type Drain = { rerun: boolean; done: Promise<void> };

/**
 * Per-key single-flight with one trailing re-run. A call while the key's
 * task is running marks it dirty and joins the current drain; the drain
 * re-runs once more after the current pass, so work requested mid-run is
 * never lost, yet at most one run per key is in flight and at most one is
 * pending — however many callers pile up. `task` must not reject.
 */
export function singleFlightPerKey(task: KeyedTask): KeyedTask {
  const active = new Map<string, Drain>();
  const drain = async (key: string, state: Drain): Promise<void> => {
    try {
      do {
        state.rerun = false;
        await task(key);
      } while (state.rerun);
    } finally {
      active.delete(key);
    }
  };
  return (key) => {
    const current = active.get(key);
    if (current) {
      current.rerun = true;
      return current.done;
    }
    const state: Drain = { rerun: false, done: Promise.resolve() };
    active.set(key, state);
    state.done = drain(key, state);
    return state.done;
  };
}

/**
 * One co-occurrence pass; never rejects. The try/catch extends the
 * detached contract to synchronous throws (e.g. storage not yet
 * initialized), which would otherwise escape the ResultAsync.
 */
async function sweepOnce(workspaceId: string): Promise<void> {
  try {
    const result = await new CoOccurrenceRepository().sweep(workspaceId);
    result.match(
      (summary) => {
        if (summary.upserted > 0 || summary.pruned > 0) {
          logger.info(
            { workspaceId, ...summary },
            "graph.cooccurrence sweep applied",
          );
        }
      },
      (error) => {
        logger.warn(
          { workspaceId, err: error.message },
          "graph.cooccurrence sweep failed",
        );
      },
    );
  } catch (error) {
    logger.warn({ workspaceId, error }, "graph.cooccurrence sweep skipped");
  }
}

/**
 * The sweep is a full-workspace pass, so N artifacts landing together need
 * one pass after the last of them, not N overlapping ones: coalesce per
 * workspace.
 */
const sweepCoalesced = singleFlightPerKey(sweepOnce);

/**
 * Fire-and-forget derived-graph maintenance after extraction lands: the
 * co-occurrence sweep plus relation-weight decay. Detached on purpose —
 * both operate on derived data, so a failure must never fail the
 * extraction that triggered it, and a missed pass self-heals on the next
 * one (both are idempotent). The sweep is coalesced per workspace (see
 * {@link singleFlightPerKey}); decay stays one cheap UPDATE per trigger so
 * its half-life keeps tracking ingestion activity rather than wall-clock.
 */
export function sweepCoOccurrencesDetached(workspaceId: string): void {
  void sweepCoalesced(workspaceId);
  try {
    voidMark(
      new RelationRepository().decayWeights(workspaceId).map((nudged) => {
        if (nudged > 0) {
          logger.info({ workspaceId, nudged }, "graph.relation-weight decay");
        }
        return undefined;
      }),
    );
  } catch (error) {
    logger.warn({ workspaceId, error }, "graph.relation-weight decay skipped");
  }
}
