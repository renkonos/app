import { artifacts, getDb } from "@renkonos/storage";
import { and, desc, eq } from "drizzle-orm";
import { getDashboardServices } from "~/server/agent/services";

export type RecentWebArtifact = {
  id: string;
  title: string;
  url: string | null;
  excerpt: string | null;
  createdAt: string;
};

export async function listRecentWebArtifacts(
  workspaceId: string,
  limit = 5,
): Promise<RecentWebArtifact[]> {
  await getDashboardServices();
  const db = getDb();
  const rows = await db
    .select({
      id: artifacts.id,
      title: artifacts.title,
      metadata: artifacts.metadata,
      createdAt: artifacts.createdAt,
    })
    .from(artifacts)
    .where(
      and(eq(artifacts.workspaceId, workspaceId), eq(artifacts.type, "web")),
    )
    .orderBy(desc(artifacts.createdAt))
    .limit(Math.min(Math.max(limit, 1), 25));

  return rows.map((r) => {
    const meta = (r.metadata ?? {}) as {
      url?: unknown;
      excerpt?: unknown;
    };
    return {
      id: r.id,
      title: r.title,
      url: typeof meta.url === "string" ? meta.url : null,
      excerpt: typeof meta.excerpt === "string" ? meta.excerpt : null,
      createdAt: r.createdAt?.toISOString() ?? "",
    };
  });
}
