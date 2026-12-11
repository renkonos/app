/**
 * Rank-ordered categorical palette. The four vibrant chart tokens come
 * first (maximally distinct), then 50% oklch mixes of non-adjacent
 * pairs fill ranks 5–8. Frequency-ranked assignment means the most
 * common entity types always claim the most distinguishable hues —
 * unlike hashing, two types can never collide onto the same swatch.
 */
const TYPE_PALETTE = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "color-mix(in oklch, var(--chart-1) 50%, var(--chart-3))",
  "color-mix(in oklch, var(--chart-2) 50%, var(--chart-4))",
  "color-mix(in oklch, var(--chart-1) 50%, var(--chart-4))",
  "color-mix(in oklch, var(--chart-2) 50%, var(--chart-3))",
] as const;

/**
 * Long-tail types past the palette share one muted swatch — by then
 * they're low-count stragglers the legend sorts last anyway, and a
 * shared grey reads more honestly than eight near-identical mixes.
 */
export const FALLBACK_TYPE_COLOR =
  "color-mix(in oklch, var(--muted-foreground) 70%, var(--chart-5))";

export type TypeColorScale = (type: string) => string;

/**
 * Builds a type → color scale from types ranked most-frequent first
 * (callers break count ties deterministically, e.g. alphabetically,
 * so colors are stable for a given dataset).
 */
export function createTypeColorScale(rankedTypes: string[]): TypeColorScale {
  const byType = new Map<string, string>();
  rankedTypes.forEach((type, rank) => {
    byType.set(type, TYPE_PALETTE[rank] ?? FALLBACK_TYPE_COLOR);
  });
  return (type) => byType.get(type) ?? FALLBACK_TYPE_COLOR;
}
