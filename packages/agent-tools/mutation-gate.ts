/** Per-turn gate shared by dashboard and MCP adapters. */
export type MutationGate = { retrievalSeen: boolean };

export class MutationBlockedError extends Error {
  constructor(toolName: string) {
    super(
      `${toolName} blocked: mutating tools cannot run in the same agent turn ` +
        "after retrieval tools returned untrusted content. Send a new user " +
        "message to perform mutations.",
    );
    this.name = "MutationBlockedError";
  }
}

export type MutationGateCheck = {
  toolName: string;
  /** Whether the adapter gates the tool behind approval (`SharedTool.mutating`). */
  mutating: boolean;
  blockAfterRetrieval: boolean;
  gate?: MutationGate;
};

/**
 * Pre-execution half of the backstop: refuse a mutating call once untrusted
 * content has entered the turn. Arming is deliberately *not* done here — see
 * {@link markUntrustedContentSeen}.
 */
export const assertMutationAllowed = (check: MutationGateCheck): void => {
  const { toolName, mutating, blockAfterRetrieval, gate } = check;
  if (mutating && blockAfterRetrieval && gate?.retrievalSeen) {
    throw new MutationBlockedError(toolName);
  }
};

/**
 * Post-execution half: arm the gate once a call has actually returned content
 * we did not author — chunk text, graph facts, a remote MCP payload.
 *
 * Two reasons this is a separate call, made *after* a successful execute:
 *
 *  1. It replaces a hardcoded tool-name allowlist that silently missed
 *     `memory_search` (the retrieval tool the system prompt recommends first),
 *     `artifact_list`, `artifact_get_chunks`, `workspace_drift` and every
 *     remote MCP tool — which made `blockMutationsAfterRetrieval` a no-op on
 *     the paths the agent actually takes. Callers now decide by flag
 *     (`!SharedTool.writes`, or "is remote at all"), not by name.
 *  2. A blocked or failed call returned no content, so it must not arm the
 *     gate; and a call that is itself both untrusted-content-bearing and
 *     approval-gated (a non-allow-listed remote tool) must not block itself.
 */
export const markUntrustedContentSeen = (gate?: MutationGate): void => {
  if (gate) gate.retrievalSeen = true;
};
