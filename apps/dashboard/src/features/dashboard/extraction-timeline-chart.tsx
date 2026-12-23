import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@renkonos/ui";
import tw from "@styled-cva/react";
import { Activity } from "lucide-react";
import { useViewer } from "~/hooks/use-viewer";
import { shortDay } from "~/lib/dates";
import type { DailyCountRow } from "./overview-chart-types";

const DayBar = tw.div("w-full transition-colors", {
  variants: {
    $filled: {
      true: "rounded-t-xs bg-primary/70 group-hover/bar:bg-primary",
      false: "bg-border/70 group-hover/bar:bg-muted-foreground/50",
    },
  },
});

type ExtractionTimelineChartProps = {
  timeline: DailyCountRow[];
};

/**
 * Entities extracted per day. One measure, one hue; empty days render as a
 * baseline tick so gaps between ingestion bursts stay visible instead of
 * collapsing into a falsely continuous series.
 */
export function ExtractionTimelineChart({
  timeline,
}: ExtractionTimelineChartProps) {
  const viewer = useViewer();
  // The server already cut the days, so UTC prints each one unchanged.
  const dayLabel = (day: string): string =>
    shortDay(`${day}T00:00:00Z`, { ...viewer, timeZone: "UTC" });
  const max = timeline.reduce((m, d) => Math.max(m, d.count), 0);
  const total = timeline.reduce((sum, d) => sum + d.count, 0);
  const activeDays = timeline.filter((d) => d.count > 0).length;
  const first = timeline[0];
  const last = timeline[timeline.length - 1];

  return (
    <Card className="surface-panel overflow-hidden">
      <CardHeader className="border-b border-border/60">
        <CardTitle className="font-display text-lg font-medium">
          Extraction activity
        </CardTitle>
        <CardDescription>
          {total > 0
            ? `${total} entities over ${activeDays} active ${activeDays === 1 ? "day" : "days"}, last ${timeline.length} days.`
            : `Nothing extracted in the last ${timeline.length} days.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="py-4">
        {total === 0 ? (
          <Empty className="py-6 border-none">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Activity aria-hidden />
              </EmptyMedia>
              <EmptyTitle className="text-sm">
                No extraction activity
              </EmptyTitle>
              <EmptyDescription>
                No entities extracted in the last {timeline.length || 30} days.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <div
              className="flex h-16 items-end gap-px"
              role="img"
              aria-label={`Entities extracted per day over the last ${timeline.length} days: ${total} total across ${activeDays} active days, peaking at ${max} in a day.`}
            >
              {timeline.map((d) => (
                <div
                  key={d.day}
                  className="group/bar flex h-full flex-1 items-end"
                  title={`${dayLabel(d.day)} · ${d.count} ${d.count === 1 ? "entity" : "entities"}`}
                >
                  <DayBar
                    $filled={d.count > 0}
                    style={{
                      height:
                        d.count > 0 && max > 0
                          ? `${Math.max(8, (d.count / max) * 100)}%`
                          : "1px",
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-2 flex justify-between font-mono text-[11px] text-muted-foreground">
              <span suppressHydrationWarning>
                {first ? dayLabel(first.day) : ""}
              </span>
              <span suppressHydrationWarning>
                {last ? dayLabel(last.day) : ""}
              </span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
