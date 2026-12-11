export type IngestionMode = "single" | "batch" | "upload";
export type BatchSource = "paste" | "drilldown" | "repo" | "gitrepo";

export type WebIngestionSearch = {
  job?: string;
  mode?: IngestionMode;
  bsource?: BatchSource;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const parseMode = (value: unknown): IngestionMode | undefined =>
  value === "single" || value === "batch" || value === "upload"
    ? value
    : undefined;

const parseBatchSource = (value: unknown): BatchSource | undefined =>
  value === "paste" ||
  value === "drilldown" ||
  value === "repo" ||
  value === "gitrepo"
    ? value
    : undefined;

export function parseWebIngestionSearch(
  s: Record<string, unknown>,
): WebIngestionSearch {
  const out: WebIngestionSearch = {};
  const job = typeof s?.job === "string" ? s.job.trim() : "";
  if (job !== "" && UUID_RE.test(job)) out.job = job;
  const mode = parseMode(s?.mode);
  if (mode) out.mode = mode;
  const bsource = parseBatchSource(s?.bsource);
  if (bsource) out.bsource = bsource;
  return out;
}
