import { getSessionUserId } from "~/server/require-session";
import { type DashboardServices, getDashboardServices } from "./services";
import { runAgentTurn } from "./turn";

/**
 * Dependencies the dashboard's chat route handlers need at request time.
 *
 * Bundling them into a single shape gives the routes a uniform "deps"
 * argument and gives tests a single place to build a fake. Production
 * code uses `defaultRouteServices`; tests build a partial fake and
 * pass it directly to `createChat*Handler`. This avoids module-level
 * mocks (which are process-wide in bun-test and bleed across spec
 * files) and keeps the existing constructor-injection style.
 *
 * Lives in its own module (not `services.ts`) so the composition root
 * never imports `runAgentTurn` — `turn.ts` imports the composition root,
 * and the previous arrangement made the two modules circular.
 */
export type RouteServices = {
  /**
   * Runs an agent turn end-to-end. Resolved at module load (not behind
   * a `getDashboardServices()` await) because the function itself is
   * pure — its own DB/LLM dependencies are loaded lazily inside.
   */
  runAgentTurn: typeof runAgentTurn;
  /**
   * Lazy resolver for the cached service graph. Stays a function (not
   * an unwrapped value) so route module load doesn't have to await
   * Postgres init at import time, and so tests can install a synchronous
   * fake without faking module timing.
   */
  getDashboardServices: () => Promise<DashboardServices>;
  /**
   * Resolves the better-auth session on a raw Request, or null when the
   * caller is not signed in. Injected so route tests can stub auth
   * without a database.
   */
  getSessionUserId: (request: Request) => Promise<string | null>;
};

/**
 * The production wiring of `RouteServices`. Routes use this directly;
 * tests construct a different value.
 */
export const defaultRouteServices: RouteServices = {
  runAgentTurn,
  getDashboardServices,
  getSessionUserId,
};
