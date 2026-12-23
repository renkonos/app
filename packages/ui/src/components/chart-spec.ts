import { z } from "zod";

/**
 * Below this a chart reads as decoration, not data; above it the labels
 * collide and a table would serve better. Enforced once here so the
 * ```chart fence and `memory_query`'s shape sniff decline the same extremes.
 */
export const MIN_POINTS = 2;
export const MAX_POINTS = 24;

const chartPoint = z.object({
  // Models label buckets with years and months as often as with strings.
  label: z.union([z.string(), z.number()]).transform(String),
  value: z.number().finite(),
});

/**
 * The one shape the assistant writes to draw a chart, whichever route it
 * takes: returned from a `memory_query` script when the numbers live in the
 * database, or emitted in a ```chart fence when it already holds them.
 *
 * This is a render convention, not a wire contract — `memoryQueryOutput`
 * deliberately stays `result: z.unknown()`, so a script returning something
 * unchartable is still a successful tool call that shows its JSON.
 */
export const chartSpec = z.object({
  type: z.enum(["bar", "line", "area"]).default("bar"),
  title: z.string().optional(),
  data: z.array(chartPoint).min(MIN_POINTS).max(MAX_POINTS),
});

export type ChartSpec = z.infer<typeof chartSpec>;
export type ChartPoint = ChartSpec["data"][number];

/** Lifts a bare series into a default bar spec, or null outside the bounds. */
export const barSpec = (data: ChartPoint[]): ChartSpec | null =>
  data.length >= MIN_POINTS && data.length <= MAX_POINTS
    ? { type: "bar", data }
    : null;
