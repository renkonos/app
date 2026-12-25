import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  MergeIcon,
  MetaLabel,
  RenkonSpinner,
} from "@renkonos/ui";
import tw from "@styled-cva/react";
import { Check, RefreshCw } from "lucide-react";
import type * as React from "react";
import { MergeSuggestionsList } from "./merge-suggestions-list";
import { useMergeSuggestionsPanel } from "./use-merge-suggestions-panel";

type MergeSuggestionsPanelProps = {
  workspaceId: string;
  onMerged?: () => void;
};

type NoticeProps = {
  children: React.ReactNode;
  tone?: "muted" | "destructive";
};

const NoticeRow = tw.div("flex items-center gap-2 text-xs", {
  variants: {
    $tone: {
      muted: "text-muted-foreground",
      destructive: "text-destructive",
    },
  },
});

const RefreshIcon = tw(RefreshCw, "size-3", {
  variants: { $spinning: "animate-spin" },
});

const SuggestionsContent = tw(CardContent, "p-0 transition-opacity", {
  variants: { $stale: "pointer-events-none opacity-60" },
});

const Notice = ({ children, tone = "muted" }: NoticeProps) => (
  <CardContent>
    {/* div, not p: children include RenkonSpinner, which renders a div. */}
    <NoticeRow $tone={tone}>{children}</NoticeRow>
  </CardContent>
);

export function MergeSuggestionsPanel({
  workspaceId,
  onMerged,
}: MergeSuggestionsPanelProps) {
  const panel = useMergeSuggestionsPanel(workspaceId, onMerged);
  const anyPending =
    panel.singleMergeMutation.isPending || panel.bulkMergeMutation.isPending;
  const count = panel.suggestions.length;

  return (
    <Card className="border-border/50">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <hgroup className="flex items-center gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <MergeIcon className="size-3.5 text-primary" aria-hidden />
            Suggested merges
          </CardTitle>
          {count > 0 && (
            <Badge variant="outline" className="font-mono text-[11px]">
              {count}
            </Badge>
          )}
          <MetaLabel as="p">Potential duplicate pairs</MetaLabel>
        </hgroup>
        <Button
          size="sm"
          variant="outline"
          onClick={panel.refresh}
          disabled={panel.query.isFetching || anyPending}
          aria-label="Refresh merge suggestions"
        >
          <RefreshIcon $spinning={panel.query.isFetching} aria-hidden />
          Refresh
        </Button>
      </CardHeader>

      {panel.query.isLoading ? (
        <Notice>
          <RenkonSpinner className="size-3.5" aria-hidden />
          Comparing entities for duplicates…
        </Notice>
      ) : panel.query.isError ? (
        <Notice tone="destructive">
          Couldn&apos;t load suggestions:{" "}
          {panel.query.error instanceof Error
            ? panel.query.error.message
            : "unknown error"}
        </Notice>
      ) : count === 0 ? (
        <CardContent>
          <Empty className="py-8 border-none">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Check className="text-primary" aria-hidden />
              </EmptyMedia>
              <EmptyTitle className="text-sm">
                No duplicate entities found
              </EmptyTitle>
              <EmptyDescription>
                No likely entity duplicates detected in this workspace.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      ) : (
        // Dimmed and inert while refetching, so a row can't be merged in the
        // instant before the list it came from is replaced.
        <SuggestionsContent $stale={panel.query.isFetching}>
          <MergeSuggestionsList
            suggestions={panel.suggestions}
            selectedKeys={panel.selectedKeys}
            selection={panel.selection}
            allSelected={
              count > 0 && panel.selection.selectedSuggestions.length === count
            }
            anyPending={anyPending || panel.query.isFetching}
            bulkConfirmOpen={panel.bulkConfirmOpen}
            bulkMergePending={panel.bulkMergeMutation.isPending}
            onBulkConfirmOpenChange={panel.setBulkConfirmOpen}
            onToggleAll={panel.toggleAllSuggestions}
            onToggleSuggestion={panel.toggleSuggestion}
            onMergeSingle={(sourceId, targetId) =>
              panel.singleMergeMutation.mutate({ sourceId, targetId })
            }
            onBulkMerge={() =>
              panel.bulkMergeMutation.mutate(
                panel.selection.selectedSuggestions,
              )
            }
          />
        </SuggestionsContent>
      )}
    </Card>
  );
}
