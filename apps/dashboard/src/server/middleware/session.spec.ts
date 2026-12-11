import { describe, expect, it } from "bun:test";
import { isRedirect } from "@tanstack/react-router";
import { authMiddleware, type SessionUser, sessionMiddleware } from "./session";

const user: SessionUser = {
  id: "u1",
  email: "a@example.com",
  name: "Ada",
  role: "user",
};

type GuardResult = { context: { user: SessionUser } };

type GuardCtx = {
  context: { user: SessionUser | null };
  next: (opts: GuardResult) => GuardResult;
};

type GuardRun = { result: GuardResult | undefined; reachedNext: boolean };

/**
 * Drives the guard's server half directly with a recording `next` — the
 * surrounding machinery needs a live request, and the branch worth pinning is
 * whether the handler runs at all.
 */
const runGuard = (sessionUser: SessionUser | null): GuardRun => {
  let reachedNext = false;
  const next = (opts: GuardResult): GuardResult => {
    reachedNext = true;
    return opts;
  };
  // The real ctx also carries `data`/`method`/`signal`/`serverFnMeta`, none of
  // which the guard reads, so it is narrowed to the two fields under test.
  const server = authMiddleware.options.server as unknown as (
    ctx: GuardCtx,
  ) => GuardResult;
  const result = server({ context: { user: sessionUser }, next });
  return { result, reachedNext };
};

describe("authMiddleware", () => {
  it("passes a signed-in user through to the handler", () => {
    const { result, reachedNext } = runGuard(user);
    expect(reachedNext).toBe(true);
    expect(result?.context.user).toEqual(user);
  });

  it("redirects to /login instead of running the handler when anonymous", () => {
    let reached = false;
    try {
      runGuard(null);
      reached = true;
    } catch (thrown) {
      // Matches the root route guard rather than surfacing a stack trace.
      expect(isRedirect(thrown)).toBe(true);
      expect((thrown as { options: { to?: string } }).options.to).toBe(
        "/login",
      );
    }
    expect(reached).toBe(false);
  });

  it("builds on sessionMiddleware rather than resolving the session twice", () => {
    // `flattenMiddlewares` dedupes on identity, so naming sessionMiddleware
    // here costs no extra getSession round trip even though it is also
    // registered globally in src/start.ts.
    expect(authMiddleware.options.middleware).toEqual([sessionMiddleware]);
  });

  it("keeps sessionMiddleware at the root of the chain", () => {
    expect(sessionMiddleware.options.middleware).toBeUndefined();
  });
});
