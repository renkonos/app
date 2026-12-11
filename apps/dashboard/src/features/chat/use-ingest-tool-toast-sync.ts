import { useQueryClient } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { useEffect } from "react";
import { ACTIVE_INGESTIONS_QUERY_KEY } from "~/lib/active-ingestions-query";

const INGEST_TOOL_NAMES = new Set([
  "artifact_ingest",
  "artifact_ingest_web",
  "artifact_ingest_repo",
  "artifact_ingest_git_repo",
  "memory_remember",
  "artifact_upsert",
  "artifact_update",
]);

const IN_FLIGHT_STATES = new Set([
  "input-streaming",
  "input-available",
  "approval-responded",
]);

const isIngestToolName = (name: string): boolean => INGEST_TOOL_NAMES.has(name);

type PartWithState = { type: string; state?: string; toolName?: string };

const toolNameFromPart = (part: PartWithState): string | null => {
  if (part.type === "dynamic-tool" && typeof part.toolName === "string") {
    return part.toolName;
  }
  if (part.type.startsWith("tool-")) {
    return part.type.slice("tool-".length);
  }
  return null;
};

/** True when any message carries an in-flight ingest-family tool call. */
export function hasInFlightIngestTool(messages: UIMessage[]): boolean {
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      const typed = part as PartWithState;
      const name = toolNameFromPart(typed);
      if (!name || !isIngestToolName(name)) continue;
      if (typed.state && IN_FLIGHT_STATES.has(typed.state)) return true;
    }
  }
  return false;
}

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
