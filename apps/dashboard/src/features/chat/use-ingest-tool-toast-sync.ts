import type { UIMessage } from "@tanstack/ai";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ACTIVE_INGESTIONS_QUERY_KEY } from "~/lib/active-ingestions-query";
import { toolCallView } from "./tool-call-view";

const INGEST_TOOL_NAMES = new Set([
  "artifact_ingest",
  "artifact_ingest_web",
  "artifact_ingest_repo",
  "artifact_ingest_git_repo",
  "memory_remember",
  "artifact_upsert",
  "artifact_update",
]);

const IN_FLIGHT_STATES: ReadonlySet<string> = new Set([
  "input-streaming",
  "input-available",
]);

/** True when any message carries an in-flight ingest-family tool call. */
export const hasInFlightIngestTool = (messages: UIMessage[]): boolean =>
  messages.some((message) =>
    message.parts.some(
      (part) =>
        part.type === "tool-call" &&
        INGEST_TOOL_NAMES.has(part.name) &&
        // Not live: after a refresh, the shelf's own poll finds the job.
        IN_FLIGHT_STATES.has(toolCallView(message, part, false).state),
    ),
  );

/**
 * When the agent starts an ingest tool, poke the floating ingestion shelf
 * so the long-running job card appears without waiting for the idle poll.
 * Keeps refreshing while the tool is in flight — enqueue happens after
 * approval / execute, so a single rising-edge invalidate can miss it.
 */
export function useIngestToolToastSync(messages: UIMessage[]): void {
  const qc = useQueryClient();
  const inFlight = hasInFlightIngestTool(messages);

  useEffect(() => {
    if (!inFlight) return;
    void qc.invalidateQueries({ queryKey: ACTIVE_INGESTIONS_QUERY_KEY });
    const id = window.setInterval(() => {
      void qc.invalidateQueries({ queryKey: ACTIVE_INGESTIONS_QUERY_KEY });
    }, 1_000);
    return () => window.clearInterval(id);
  }, [inFlight, qc]);
}
