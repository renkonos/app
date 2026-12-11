/** Provenance label stored on artifact metadata and surfaced at retrieval. */
export type SourceTrust = "user" | "web" | "upload" | "agent";

export const SOURCE_TRUST_KEY = "sourceTrust";

const SOURCE_TRUST_VALUES: ReadonlySet<string> = new Set([
  "user",
  "web",
  "upload",
  "agent",
]);

export const isSourceTrust = (value: unknown): value is SourceTrust =>
  typeof value === "string" && SOURCE_TRUST_VALUES.has(value);

/** Infer trust from artifact type when callers do not set it explicitly. */
export const sourceTrustForArtifactType = (
  type: string,
  existing?: unknown,
): SourceTrust => {
  if (isSourceTrust(existing)) return existing;
  if (type === "web") return "web";
  if (type === "upload") return "upload";
  return "user";
};

/** Merge `sourceTrust` into artifact metadata before persistence. */
export const withSourceTrust = (
  metadata: Record<string, unknown>,
  type: string,
): Record<string, unknown> => ({
  ...metadata,
  [SOURCE_TRUST_KEY]: sourceTrustForArtifactType(
    type,
    metadata[SOURCE_TRUST_KEY],
  ),
});

/** Read trust from persisted artifact metadata (defaults to `user`). */
export const readSourceTrust = (
  metadata: Record<string, unknown> | undefined,
  type: string,
): SourceTrust =>
  sourceTrustForArtifactType(type, metadata?.[SOURCE_TRUST_KEY]);
