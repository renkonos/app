import { createCsrfMiddleware, createStart } from "@tanstack/react-start";
import { sessionMiddleware } from "~/server/middleware/session";

/**
 * Start installs its CSRF middleware automatically *only* while an app has no
 * `src/start.ts`. Defining this file opts out of that, so it has to be
 * registered by hand — otherwise adding global middleware would silently
 * remove cross-site protection from every server function.
 *
 * Server functions are same-origin RPC endpoints; the filter keeps the check
 * on them rather than on every request the app serves.
 */
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

/**
 * TanStack Start instance, picked up by convention from `src/start.ts`.
 *
 * `sessionMiddleware` is global so every server function has `context.user`
 * without repeating the cookie dance. Requiring a session is deliberately
 * *not* global: `getAuthStatus` must answer for anonymous callers, and global
 * middleware runs first, so it cannot see a per-function opt-out. Enforcement
 * lives at the call site via `authMiddleware`, with a lint rule
 * (`biome/plugins/require-server-fn-middleware.grit`) making it non-optional.
 */
export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
  functionMiddleware: [sessionMiddleware],
}));
