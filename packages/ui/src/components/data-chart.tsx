import { match } from "@onrails/pattern";
import tw from "@styled-cva/react";
import { ChartArea, ChartColumn, ChartLine } from "lucide-react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";
import { z } from "zod";
import { META_LABEL_CLASSES } from "./brand/typography";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "./ui/chart";
import { Marker, MarkerContent, MarkerIcon } from "./ui/marker";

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

const CHART_CONFIG = {
  value: { label: "Value", color: "var(--chart-1)" },
} satisfies ChartConfig;

/** Past this many bars the labels overlap horizontally and need angling. */
const CROWDED_POINTS = 6;

const ChartFigure = tw.figure`my-2 space-y-1`;

/**
 * The title reads as a rule-flanked caption over the plot — `Marker`'s
 * separator variant, rendered as the `<figcaption>` the figure needs so the
 * caption stays a direct child. Typography is the dashboard's microlabel
 * motif, composed in rather than re-typed; it overrides `Marker`'s own
 * `text-sm` through tailwind-merge.
 */
// styled-cva calls every `${}` interpolation as `(props) => string`; a bare
// string interpolation throws "is not a function" at render.
const metaLabelClasses = () => META_LABEL_CLASSES;
const ChartCaption = tw(Marker)`${metaLabelClasses}`;

const ChartFrame = tw(
  ChartContainer,
)`aspect-auto h-56 w-full rounded-md bg-muted/40 p-2`;

type DataChartProps = {
  spec: ChartSpec;
  className?: string;
};

/**
 * Renders a {@link ChartSpec}. One `ComposedChart` shell with a switched mark
 * rather than three chart components, so axes, grid and tooltip stay
 * identical across types.
 */
export function DataChart({ spec, className }: DataChartProps) {
  const crowded = spec.data.length > CROWDED_POINTS;

  return (
    <ChartFigure className={className}>
      {spec.title && (
        <ChartCaption variant="separator" render={<figcaption />}>
          <MarkerIcon>
            {match(spec.type)
              .with("bar", () => <ChartColumn />)
              .with("line", () => <ChartLine />)
              .with("area", () => <ChartArea />)
              .exhaustive()}
          </MarkerIcon>
          <MarkerContent>{spec.title}</MarkerContent>
        </ChartCaption>
      )}
      <ChartFrame config={CHART_CONFIG}>
        <ComposedChart
          accessibilityLayer
          data={spec.data}
          margin={{ left: 4, top: 8 }}
        >
          <CartesianGrid vertical={false} strokeOpacity={0.3} />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            tick={{ fontSize: 11 }}
            interval={0}
            angle={crowded ? -30 : 0}
            textAnchor={crowded ? "end" : "middle"}
            height={crowded ? 56 : 24}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={36}
            tick={{ fontSize: 11 }}
          />
          <ChartTooltip content={<ChartTooltipContent hideLabel />} />
          {match(spec.type)
            .with("bar", () => (
              <Bar dataKey="value" fill="var(--color-value)" radius={3} />
            ))
            .with("line", () => (
              <Line
                dataKey="value"
                stroke="var(--color-value)"
                strokeWidth={2}
                dot={false}
              />
            ))
            .with("area", () => (
              <Area
                dataKey="value"
                stroke="var(--color-value)"
                fill="var(--color-value)"
                fillOpacity={0.2}
                strokeWidth={2}
              />
            ))
            .exhaustive()}
        </ComposedChart>
      </ChartFrame>
    </ChartFigure>
  );
}
