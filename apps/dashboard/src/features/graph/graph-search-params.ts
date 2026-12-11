export const MIN_HOPS = 1;
export const MAX_HOPS = 4;
export const DEFAULT_HOPS = 2;

export type GraphSearchParams = {
  q?: string;
  focus?: string;
  hops?: number;
  /** Opt-out to the legacy 2D canvas (?renderer=2d); absent = WebGPU. */
  renderer?: "2d";
  /**
   * Opt-in to flat 2.5D force + soft-tilt orbit (?layout=flat).
   * Absent = free-Z 3D force + full polar orbit.
   */
  layout?: "flat";
  /** Opt-in to rendering degree-0 nodes (?isolated=show); absent = hidden. */
  isolated?: "show";
};

export type GraphUpdateSearchOpts = { replace?: boolean };

export type GraphUpdateSearchFn = (
  fn: (prev: GraphSearchParams) => GraphSearchParams,
  opts?: GraphUpdateSearchOpts,
) => void;

export const clampHops = (value: number): number =>
  Math.min(MAX_HOPS, Math.max(MIN_HOPS, Math.trunc(value)));

/**
 * Absent or invalid values parse to `undefined` rather than
 * materialized defaults, so the optional types stay honest, defaulting
 * happens in one place (the `?? DEFAULT_HOPS` at the consumer), and
 * `updateSearch` spreads don't serialize noise like `?q=&hops=2`.
 */
export function parseGraphSearchParams(
  search: Record<string, unknown>,
): GraphSearchParams {
  const hops =
    typeof search.hops === "string" || typeof search.hops === "number"
      ? Number(search.hops)
      : Number.NaN;
  return {
    q:
      typeof search.q === "string" && search.q.length > 0
        ? search.q
        : undefined,
    focus:
      typeof search.focus === "string" && search.focus.length > 0
        ? search.focus
        : undefined,
    hops: Number.isFinite(hops) ? clampHops(hops) : undefined,
    renderer: search.renderer === "2d" ? "2d" : undefined,
    layout: search.layout === "flat" ? "flat" : undefined,
    isolated: search.isolated === "show" ? "show" : undefined,
  };
}
