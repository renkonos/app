import {
  barSpec,
  type ChartPoint,
  type ChartSpec,
  chartSpec,
} from "@renkonos/ui";
import { z } from "zod";

/**
 * Charting for tools whose answer is numbers — `artifact_aggregate`, and
 * `memory_query`, whose whole point is aggregation ("count artifacts by
 * type", "entities per month").
 *
 * A script that returns a {@link chartSpec} gets exactly the chart it asked
 * for, type and title included. Everything below that is a shape sniff for
 * the series a model writes when it wasn't aiming at a chart at all; those
 * lift to a default bar. Anything unrecognisable falls through to the
 * generic JSON payload.
 */

/** `{ label, value }[]` — the shape a model writes when asked for a breakdown. */
const labelledSeries = z
  .array(
    z.object({
      label: z.union([z.string(), z.number()]),
      value: z.number().finite(),
    }),
  )
  .min(1);

/** `{ typeA: 3, typeB: 7 }` — the other shape models reach for. */
const numericRecord = z.record(z.string(), z.number().finite());

const fromRecord = (value: unknown): ChartPoint[] | null => {
  const parsed = numericRecord.safeParse(value);
  return !parsed.success
    ? null
    : Object.entries(parsed.data).map(([label, v]) => ({
        label,
        value: v,
      }));
};

const fromSeries = (value: unknown): ChartPoint[] | null => {
  const parsed = labelledSeries.safeParse(value);
  return !parsed.success
    ? null
    : parsed.data.map((p) => ({ label: String(p.label), value: p.value }));
};

/**
 * The result the sandbox returns is wrapped by `memory_query`'s output
 * schema, so look at `result` — first for a full spec, then tolerating the
 * model having returned the series bare, nested under a `series`/`data` key,
 * or as a plain record.
 */
export function parseChartable(output: unknown): ChartSpec | null {
  if (typeof output !== "object" || output === null) return null;
  const { result } = output as { result?: unknown };
  if (result === undefined) return null;

  const spec = chartSpec.safeParse(result);
  if (spec.success) return spec.data;

  const nested =
    typeof result === "object" && result !== null
      ? (result as Record<string, unknown>)
      : {};

  const points =
    fromSeries(result) ??
    fromSeries(nested.series) ??
    fromSeries(nested.data) ??
    fromRecord(result);

  return points ? barSpec(points) : null;
}
