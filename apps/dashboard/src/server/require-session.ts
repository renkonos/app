import { getAuth } from "~/server/auth";

/**
 * Session check for raw HTTP API routes (chat stream, voice proxies) —
 * the route-guard redirect only protects pages, so every API surface
 * validates the better-auth cookie itself. Returns the user id or null.
 */
export async function getSessionUserId(
  request: Request,
): Promise<string | null> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  return session?.user.id ?? null;
}
