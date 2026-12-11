import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { sessionMiddleware } from "~/server/middleware/session";

/** Session identity the root guard and UI chrome need — nothing more. */
export type AuthUserDto = {
  id: string;
  email: string;
  name: string;
  role: string;
};

export type AuthStatusDto = {
  /** True while no account exists — the setup wizard must run first. */
  setupRequired: boolean;
  user: AuthUserDto | null;
};

/**
 * Auth state for the root route guard. Reads the better-auth session off
 * the incoming request cookies (SSR and client RPC both flow through here,
 * so `document.cookie` timing never matters).
 */
export const getAuthStatus = createServerFn({ method: "GET" })
  .middleware([sessionMiddleware])
  .handler(async (): Promise<AuthStatusDto> => {
    const { countAuthUsers, getAuth } = await import("~/server/auth");
    const auth = await getAuth();
    const [userCount, session] = await Promise.all([
      countAuthUsers(),
      auth.api.getSession({ headers: getRequestHeaders() }),
    ]);
    return {
      setupRequired: userCount === 0,
      user: session?.user
        ? {
            id: session.user.id,
            email: session.user.email,
            name: session.user.name,
            role: session.user.role ?? "user",
          }
        : null,
    };
  });
