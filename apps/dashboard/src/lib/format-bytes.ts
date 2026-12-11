const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/**
 * Human-readable byte count (base 1024), e.g. `1.4 GB`, `42 MB`.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes === 0) return "0 B";

  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    UNITS.length - 1,
  );
  const value = bytes / 1024 ** exponent;

  if (exponent === 0) {
    return `${Math.round(value)} ${UNITS[exponent]}`;
  }

  const rounded = Math.round(value * 10) / 10;
  const display = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(1);
  return `${display} ${UNITS[exponent]}`;
}
