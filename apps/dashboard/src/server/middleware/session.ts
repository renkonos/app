import { redirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

/** Session identity the guards and UI chrome need — nothing more. */
export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: string;
};

/**
 * Resolves the better-auth session once per server function call and puts it
 * on the context as `user`. Registered globally in `src/start.ts`, so it runs
 * for every server function whether or not the call site names it.
 *
 * Never throws: `getAuthStatus` is the call that decides whether anyone is
 * signed in, so it has to be able to run for an anonymous caller. Enforcement
 * is {@link authMiddleware}'s job.
 *
 * `request` is only on the *request* middleware context, so the headers come
 * from `getRequestHeaders()`. That import is denied in the client bundle and
 * `start.ts` is bundled for the client too — it survives because the compiler
 * strips `createMiddleware().server()` bodies client-side, leaving the import
 * unused and shaken out.
 */
export const sessionMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const { getAuth } = await import("~/server/auth");
    const auth = await getAuth();
    const session = await auth.api.getSession({ headers: getRequestHeaders() });
    const user: SessionUser | null = session?.user
      ? {
          id: session.user.id,
          email: session.user.email,
          name: session.user.name,
          role: session.user.role ?? "user",
        }
      : null;
    return next({ context: { user } });
  },
);

/**
 * Refuses to run the handler without a session. Every server function that
 * touches workspace data must list this in `.middleware([...])` — server
 * functions are RPC endpoints reachable on their own, so the root route's
 * `beforeLoad` redirect is route UX, not the data boundary.
 *
 * `biome/plugins/require-server-fn-middleware.grit` fails the build on a
 * server function that declares no middleware, which is what keeps this from
 * depending on authors remembering.
 *
 * Throws `redirect` rather than a bare error to match the root guard
 * (`src/routes/__root.tsx`): a session that expires mid-visit lands the user
 * on /login instead of a stack trace.
 *
 * Authentication only — a signed-in user may still pass any `workspaceId`.
 * Workspace membership does not exist yet (#278 §2); this is where it lands.
 */
export const authMiddleware = createMiddleware({ type: "function" })
  .middleware([sessionMiddleware])
  .server(({ next, context }) => {
    if (!context.user) throw redirect({ to: "/login" });
    return next({ context: { user: context.user } });
  });
