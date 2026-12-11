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
  MetaLabel,
} from "@renkonos/ui";
import { ArrowRight, SquareCheckBig, TriangleAlert } from "lucide-react";
import type { MergeSuggestionDto } from "~/server/services";
import { MergeSuggestionRow } from "./merge-suggestion-row";
import {
  type BulkSelectionState,
  type SuggestionKey,
  suggestionKey,
} from "./merge-suggestions-utils";

type MergeSuggestionsListProps = {
  suggestions: MergeSuggestionDto[];
  selectedKeys: Set<SuggestionKey>;
  selection: BulkSelectionState;
  allSelected: boolean;
  anyPending: boolean;
  bulkConfirmOpen: boolean;
  bulkMergePending: boolean;
  onBulkConfirmOpenChange: (open: boolean) => void;
  onToggleAll: (checked: boolean) => void;
  onToggleSuggestion: (
    suggestion: MergeSuggestionDto,
    checked: boolean,
  ) => void;
  onMergeSingle: (sourceId: string, targetId: string) => void;
  onBulkMerge: () => void;
};

/**
 * The pairs a confirmed bulk merge will actually apply. The dialog used to
 * state only a count, so the user had to trust their own selection on an
 * action the copy itself calls hard to reverse.
 */
type BulkMergeManifestProps = {
  suggestions: MergeSuggestionDto[];
};

const BulkMergeManifest = ({ suggestions }: BulkMergeManifestProps) => (
  <ul className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border border-border/50 bg-muted/20 p-2">
    {suggestions.map((s) => (
      <li
        key={suggestionKey(s)}
        className="flex min-w-0 items-center gap-2 text-xs"
      >
        <span className="truncate text-muted-foreground line-through">
          {s.source.name}
        </span>
        <ArrowRight
          className="size-3 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="truncate font-medium">{s.target.name}</span>
      </li>
    ))}
  </ul>
);

export const MergeSuggestionsList = ({
  suggestions,
  selectedKeys,
  selection,
  allSelected,
  anyPending,
  bulkConfirmOpen,
  bulkMergePending,
  onBulkConfirmOpenChange,
  onToggleAll,
  onToggleSuggestion,
  onMergeSingle,
  onBulkMerge,
}: MergeSuggestionsListProps) => {
  const selectedCount = selection.selectedSuggestions.length;
  const blocked =
    selectedCount === 0 || selection.conflictCount > 0 || anyPending;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/40 px-3 py-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={allSelected}
            onCheckedChange={(checked) => onToggleAll(checked === true)}
            disabled={anyPending}
            aria-label="Select all merge suggestions"
          />
          Select all visible
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-[11px]">
            {selectedCount} selected
          </Badge>
          <Button
            size="sm"
            variant="default"
            disabled={blocked}
            onClick={() => onBulkConfirmOpenChange(true)}
          >
            <SquareCheckBig className="size-3.5" aria-hidden />
            Merge selected
          </Button>
        </div>
      </div>

      {selection.conflictMessage ? (
        <div className="flex items-start gap-2 border-b border-border/40 bg-amber-500/5 px-3 py-2 text-xs text-muted-foreground">
          <TriangleAlert
            className="mt-0.5 size-3.5 shrink-0 text-amber-600"
            aria-hidden
          />
          <p>{selection.conflictMessage}</p>
        </div>
      ) : null}

      <div className="divide-y divide-border/40">
        {suggestions.map((s) => (
          <MergeSuggestionRow
            key={suggestionKey(s)}
            suggestion={s}
            selected={selectedKeys.has(suggestionKey(s))}
            conflicting={selection.conflictKeys.has(suggestionKey(s))}
            disabled={anyPending}
            onSelectedChange={(checked) => onToggleSuggestion(s, checked)}
            onMerge={() => onMergeSingle(s.source.id, s.target.id)}
          />
        ))}
      </div>

      <AlertDialog
        open={bulkConfirmOpen}
        onOpenChange={onBulkConfirmOpenChange}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Merge {selectedCount} {selectedCount === 1 ? "pair" : "pairs"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Graph links will be rewritten onto the kept entity and the
              struck-through entities will be removed. This cannot be quickly
              reversed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <MetaLabel as="p">Merging</MetaLabel>
            <BulkMergeManifest suggestions={selection.selectedSuggestions} />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkMergePending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction disabled={blocked} onClick={onBulkMerge}>
              {bulkMergePending
                ? "Merging…"
                : `Merge ${selectedCount} ${selectedCount === 1 ? "pair" : "pairs"}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
