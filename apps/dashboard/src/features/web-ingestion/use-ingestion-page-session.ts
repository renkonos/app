import * as React from "react";
import type { IngestionJobListItem } from "~/server/services";
import type { IngestionMode, WebIngestionSearch } from "./search-params";
import { surfacedIngestionJobIds } from "./surfaced-ingestion-job-ids";
import type { RunState } from "./types";

type UseIngestionPageSessionInput = {
  mode: IngestionMode;
  recentJobs: IngestionJobListItem[];
  urlJobId: WebIngestionSearch["job"];
  runKind: RunState["kind"];
};

export function useIngestionPageSession(input: UseIngestionPageSessionInput) {
  const { mode, recentJobs, urlJobId, runKind } = input;
  const [sessionJobIds, setSessionJobIds] = React.useState<string[]>([]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset session when ingestion mode changes
  React.useEffect(() => {
    setSessionJobIds([]);
  }, [mode]);

  const excludeJobIds = React.useMemo(
    () =>
      surfacedIngestionJobIds({
        sessionJobIds,
        recentJobs,
        mode,
        urlJobId,
        runKind,
      }),
    [sessionJobIds, recentJobs, mode, urlJobId, runKind],
  );

  return { setSessionJobIds, excludeJobIds };
}
