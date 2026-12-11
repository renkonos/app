import { createServerFn } from "@tanstack/react-start";
import { sessionMiddleware } from "~/server/middleware/session";

export type BuildInfoDto = {
  /** Commit SHA of the prod build (Dagger image or native units); null in dev. */
  sha: string | null;
};

/**
 * Identifies which commit the running deployment was built from.
 * `GIT_SHA` is set by the Dagger production build (see scripts/prod-deploy.sh
 * and .github/workflows/ci.yml) and by the native units (scripts/service.ts).
 * Unset in local dev.
 */
export const getBuildInfo = createServerFn({ method: "GET" })
  .middleware([sessionMiddleware])
  .handler(
    async (): Promise<BuildInfoDto> => ({
      sha: process.env.GIT_SHA?.trim() || null,
    }),
  );
