import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Checkbox,
  cn,
  MergeIcon,
  MetaLabel,
} from "@renkonos/ui";
import { ArrowRight, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { MergeSuggestionDto } from "~/server/services";

type MergeSuggestionRowProps = {
  suggestion: MergeSuggestionDto;
  selected: boolean;
  /** Selected, but overlaps another selected pair — blocks the bulk merge. */
  conflicting: boolean;
  onSelectedChange: (checked: boolean) => void;
  onMerge: () => void;
  disabled: boolean;
};

type MergeConfidenceBadgeProps = {
  value: number;
};

export function MergeSuggestionRow({
  suggestion,
  selected,
  conflicting,
  onSelectedChange,
  onMerge,
  disabled,
}: MergeSuggestionRowProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { source, target, confidence, reason } = suggestion;
  return (
    <div
      className={cn(
        "flex items-start gap-3 p-3",
        conflicting && "bg-amber-500/5",
      )}
    >
      <Checkbox
        checked={selected}
        onCheckedChange={(checked) => onSelectedChange(checked === true)}
        disabled={disabled}
        aria-label={`Select merge suggestion ${source.name} into ${target.name}`}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <span className="truncate text-muted-foreground/80">
            {source.name}
          </span>
          <ArrowRight
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <MetaLabel className="shrink-0">Keep</MetaLabel>
          <span className="truncate font-medium">{target.name}</span>
        </div>
        <p className="text-xs text-muted-foreground line-clamp-2">{reason}</p>
        {conflicting ? (
          <p className="flex items-center gap-1.5 text-xs text-amber-600">
            <TriangleAlert className="size-3 shrink-0" aria-hidden />
            Overlaps another selected pair — deselect one to bulk merge.
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <MergeConfidenceBadge value={confidence} />
        <Button
          size="sm"
          variant="default"
          onClick={() => setConfirmOpen(true)}
          disabled={disabled}
        >
          <MergeIcon className="size-3" aria-hidden />
          Merge
        </Button>
      </div>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Merge Entities?</AlertDialogTitle>
            <AlertDialogDescription>
              This merges <strong>{source.name}</strong> into{" "}
              <strong>{target.name}</strong>. This action updates graph links
              and cannot be quickly reversed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={onMerge}
              disabled={disabled}
              aria-label={`Confirm merge of ${source.name} into ${target.name}`}
            >
              Confirm Merge
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function MergeConfidenceBadge({ value }: MergeConfidenceBadgeProps) {
  const pct = Math.min(99, Math.round(value * 100));
  const band = value >= 0.9 ? "high" : value >= 0.75 ? "med" : "low";
  return (
    <Badge
      variant="outline"
      aria-label={`Confidence ${pct} percent, ${band}`}
      className={cn(
        "shrink-0 font-mono text-[11px] tabular-nums",
        band === "low" && "border-border/40 text-muted-foreground",
        band === "med" && "border-border/60 text-foreground",
        band === "high" && "border-primary/40 text-foreground",
      )}
    >
      {pct}%
    </Badge>
  );
}
