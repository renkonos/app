import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  cn,
} from "@renkonos/ui";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { GitBranch, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { fetchServerValue } from "~/server/response";
import { deleteRepoArtifacts, type RepoGroup } from "~/server/services";

type ArtifactRepoFacetProps = {
  workspaceId: string;
  repos: RepoGroup[];
  activeRepo: string;
  onSelect: (repo: string) => void;
};

/**
 * Chips for cloned repos (from artifact `{source:git, repo}` metadata).
 * Selecting one filters the list to that repo; the active chip can delete
 * every artifact cloned from it. Hidden when no repos have been cloned.
 */
export function ArtifactRepoFacet({
  workspaceId,
  repos,
  activeRepo,
  onSelect,
}: ArtifactRepoFacetProps) {
  const router = useRouter();
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const remove = useMutation({
    mutationFn: (repo: string) =>
      fetchServerValue<{ deleted: number }>(
        () => deleteRepoArtifacts({ data: { workspaceId, repo } }),
        { deleted: 0 },
      ),
    onSuccess: async (result, repo) => {
      toast.success(`Removed ${result.deleted} files from ${repo}`);
      if (activeRepo === repo) onSelect("");
      await router.invalidate();
    },
    onError: (error) => toast.error(error.message),
    onSettled: () => setPendingDelete(null),
  });

  return repos.length === 0 ? null : (
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <GitBranch className="size-3.5" aria-hidden />
        Repositories
      </span>
      <RepoChip
        label="All"
        active={activeRepo === ""}
        onClick={() => onSelect("")}
      />
      {repos.map((group) => (
        <RepoChip
          key={group.repo}
          label={`${group.repo} (${group.count})`}
          active={activeRepo === group.repo}
          onClick={() => onSelect(group.repo)}
          onDelete={() => setPendingDelete(group.repo)}
        />
      ))}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDelete}?</AlertDialogTitle>
            <AlertDialogDescription>
              Removes every artifact (and its chunks, embeddings, and graph
              evidence) cloned from this repository. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => pendingDelete && remove.mutate(pendingDelete)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

type RepoChipProps = {
  label: string;
  active: boolean;
  onClick: () => void;
  onDelete?: () => void;
};

function RepoChip({ label, active, onClick, onDelete }: RepoChipProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs transition-colors",
        active
          ? "border-primary bg-primary/10 text-primary"
          : "border-border/60 bg-card/60 text-muted-foreground hover:bg-secondary/60",
      )}
    >
      <button type="button" onClick={onClick} className="font-mono">
        {label}
      </button>
      {onDelete && (
        <Button
          variant="ghost"
          size="xs"
          className="size-4 p-0 text-muted-foreground hover:text-destructive"
          aria-label={`Delete ${label}`}
          onClick={onDelete}
        >
          <Trash2 className="size-3" />
        </Button>
      )}
    </span>
  );
}
