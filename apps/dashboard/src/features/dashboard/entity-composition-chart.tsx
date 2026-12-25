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
  EntitiesIcon,
} from "@renkonos/ui";
import type { EntityTypeRow } from "./overview-chart-types";

type EntityCompositionChartProps = {
  entityTypes: EntityTypeRow[];
};

/** Rows beyond this fold into a single "Other" row rather than a long tail. */
const VISIBLE_ROWS = 6;

export function foldEntityTypes(
  types: EntityTypeRow[],
  visible = VISIBLE_ROWS,
): EntityTypeRow[] {
  if (types.length <= visible) return types;
  const head = types.slice(0, visible);
  const tail = types.slice(visible);
  const rest = tail.reduce((sum, t) => sum + t.count, 0);
  return rest > 0 ? [...head, { type: "Other", count: rest }] : head;
}

/**
 * Ranked bars for one measure (entity count), so identity is carried by the
 * row label and every bar shares a hue — coloring by rank would repaint the
 * chart whenever the ranking shifts.
 */
export function EntityCompositionChart({
  entityTypes,
}: EntityCompositionChartProps) {
  const rows = foldEntityTypes(entityTypes);
  const total = entityTypes.reduce((sum, t) => sum + t.count, 0);
  // "Other" is a sum, so it can be larger than the first row.
  const max = Math.max(0, ...rows.map((row) => row.count));

  return (
    <Card className="surface-panel overflow-hidden">
      <CardHeader className="border-b border-border/60">
        <CardTitle className="font-display text-lg font-medium">
          Entity types
        </CardTitle>
        <CardDescription>
          {total > 0
            ? `What the graph is made of, across ${entityTypes.length} types.`
            : "Nothing extracted yet."}
        </CardDescription>
      </CardHeader>
      <CardContent className="py-4">
        {total === 0 ? (
          <Empty className="py-6 border-none">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <EntitiesIcon aria-hidden />
              </EmptyMedia>
              <EmptyTitle className="text-sm">No entity types yet</EmptyTitle>
              <EmptyDescription>
                Add a source to extract entities and build your graph.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <table className="w-full border-separate border-spacing-y-1.5">
            <caption className="sr-only">
              Entity count by type, largest first, then all others
            </caption>
            <tbody>
              {rows.map((row) => (
                <tr key={row.type} className="group/row">
                  <th
                    scope="row"
                    className="w-28 truncate pr-3 text-left text-xs font-normal text-muted-foreground"
                    title={row.type}
                  >
                    {row.type}
                  </th>
                  <td className="w-full">
                    <div
                      className="h-2 rounded-xs bg-primary/70 transition-colors group-hover/row:bg-primary"
                      style={{
                        width: `${max > 0 ? (row.count / max) * 100 : 0}%`,
                      }}
                    />
                  </td>
                  <td className="pl-3 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                    {row.count}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
