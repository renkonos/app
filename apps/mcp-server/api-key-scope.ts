import { AsyncLocalStorage } from "node:async_hooks";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { type ApiKeyScope, isToolAllowed } from "@renkonos/core";
import { toolError } from "./tool-result.js";

/**
 * The scope of the key that authenticated the *current request*.
 *
 * Request-scoped on purpose: every HTTP request re-presents its key and
 * re-derives its scope, so a key's privileges cannot leak across requests.
 *
 * An empty store means "no issued key was used" — stdio, or the legacy
 * single-key setup — which stays unrestricted, exactly as before this existed.
 */
const scopeStorage = new AsyncLocalStorage<ApiKeyScope>();

export const runWithApiKeyScope = <T>(
  scope: ApiKeyScope | undefined,
  run: () => T,
): T => (scope ? scopeStorage.run(scope, run) : run());

export const currentApiKeyScope = (): ApiKeyScope | undefined =>
  scopeStorage.getStore();

/**
 * Refuses a call the presenting key isn't scoped for. Returns a normal tool
 * error rather than throwing, so the host sees a message it can show the user
 * instead of a transport-level failure.
 */
export function apiKeyToolGate(toolName: string): CallToolResult | null {
  const scope = currentApiKeyScope();
  return isToolAllowed(scope, toolName)
    ? null
    : toolError(
        `${toolName} is not permitted for this API key ("${scope?.name}"). ` +
          "Grant it in the RenkonOS dashboard under Settings → API keys, or " +
          "use a key with broader access.",
      );
}
