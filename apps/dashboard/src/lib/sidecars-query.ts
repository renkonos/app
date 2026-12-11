import { useQuery } from "@tanstack/react-query";
import { fetchServerList } from "~/server/response";
import {
  getSidecarsStatus,
  type SidecarStatusDto,
} from "~/server/services/sidecars";

export const SIDECARS_STATUS_QUERY_KEY = ["sidecars-status"] as const;

type SidecarsStatusQueryOptions = {
  initialData?: SidecarStatusDto[];
};

/**
 * The single browser-side snapshot for sidecar health. The shell and settings
 * both consume this query so a control action or refresh is visible everywhere.
 */
export const useSidecarsStatusQuery = (
  options: SidecarsStatusQueryOptions = {},
) =>
  useQuery<SidecarStatusDto[]>({
    queryKey: SIDECARS_STATUS_QUERY_KEY,
    queryFn: () => fetchServerList(() => getSidecarsStatus()),
    initialData: options.initialData,
  });
