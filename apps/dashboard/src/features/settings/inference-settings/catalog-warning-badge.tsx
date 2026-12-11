import { Badge } from "@renkonos/ui";
import { AlertTriangle } from "lucide-react";
import type { LlmModelDto } from "~/server/services";

type CatalogWarningBadgeProps = {
  models: LlmModelDto[];
};

export function CatalogWarningBadge({ models }: CatalogWarningBadgeProps) {
  const flagged = models.filter((m) => !m.toolCalling);
  if (flagged.length === 0) return null;
  return (
    <Badge
      variant="outline"
      className="border-amber-500/50 font-mono text-[10px] text-amber-500"
    >
      <AlertTriangle className="mr-1 size-3" aria-hidden />
      {flagged.length} model{flagged.length === 1 ? "" : "s"} flagged: no tool
      calling.
    </Badge>
  );
}
