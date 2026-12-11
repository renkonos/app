import { useQuery } from "@tanstack/react-query";
import { getEntity } from "~/server/services";
import type { EntityDetailShape } from "./types";

export const useEntityDetailQuery = (
  workspaceId: string,
  entityId: string | null,
) =>
  useQuery<EntityDetailShape | null>({
    queryKey: ["entity", workspaceId, entityId],
    queryFn: async (): Promise<EntityDetailShape | null> => {
      if (!entityId) throw new Error("Entity ID required");
      return getEntity({
        data: { workspaceId, entityId },
      }) as Promise<EntityDetailShape | null>;
    },
    enabled: !!entityId,
  });
