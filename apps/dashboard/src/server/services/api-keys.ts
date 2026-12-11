import { TOOL_NAMES } from "@renkonos/agent-tools";
import type { ApiKey, IssuedApiKey } from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDashboardServices } from "~/server/agent/services";
import { authMiddleware } from "~/server/middleware/session";
import { unwrapOrThrow } from "./unwrap";

/**
 * Issued MCP keys and their tool scopes. Every handler is admin-gated the same
 * way the rest of the settings surface is — by the route's own auth gate —
 * and none of them can return a secret except `createApiKey`, which returns it
 * exactly once because nothing stores it.
 */
const toolNameSchema = z.enum(TOOL_NAMES);

const createApiKeyInput = z.object({
  name: z.string().min(1).max(100),
  /** `null` issues an unrestricted key. */
  allowedTools: z.array(toolNameSchema).nullable(),
});

const updateApiKeyToolsInput = z.object({
  id: z.string().uuid(),
  allowedTools: z.array(toolNameSchema).nullable(),
});

const apiKeyIdInput = z.object({ id: z.string().uuid() });

export const listApiKeys = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<ApiKey[]> => {
    const { apiKeyRepo } = await getDashboardServices();
    return unwrapOrThrow(await apiKeyRepo.list());
  });

export const createApiKey = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof createApiKeyInput>) =>
    createApiKeyInput.parse(data),
  )
  .handler(async ({ data }): Promise<IssuedApiKey> => {
    const { apiKeyRepo } = await getDashboardServices();
    return unwrapOrThrow(await apiKeyRepo.create(data));
  });

export const updateApiKeyTools = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof updateApiKeyToolsInput>) =>
    updateApiKeyToolsInput.parse(data),
  )
  .handler(async ({ data }): Promise<ApiKey | null> => {
    const { apiKeyRepo } = await getDashboardServices();
    return unwrapOrThrow(
      await apiKeyRepo.updateAllowedTools(data.id, data.allowedTools),
    );
  });

export const revokeApiKey = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof apiKeyIdInput>) => apiKeyIdInput.parse(data))
  .handler(async ({ data }): Promise<ApiKey | null> => {
    const { apiKeyRepo } = await getDashboardServices();
    return unwrapOrThrow(await apiKeyRepo.revoke(data.id));
  });
