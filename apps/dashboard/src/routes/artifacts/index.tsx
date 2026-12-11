import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { resolveLegacyWorkspaceId } from "~/lib/resolve-active-workspace";

/** Mirrors `/w/$workspaceId/artifacts` search so legacy query strings survive. */
const LegacyArtifactsSearchSchema = z.object({
  q: z.string().default("").catch(""),
  repo: z.string().default("").catch(""),
  view: z.enum(["list", "tree"]).default("list").catch("list"),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(25).catch(25),
});

/**
 * Legacy list URL — parent used to string-concat `href`; typed redirect now.
 */
export const Route = createFileRoute("/artifacts/")({
  validateSearch: LegacyArtifactsSearchSchema,
  beforeLoad: async ({ search }) => {
    const workspaceId = await resolveLegacyWorkspaceId();
    throw redirect({
      to: "/w/$workspaceId/artifacts",
      params: { workspaceId },
      search,
    });
  },
});
