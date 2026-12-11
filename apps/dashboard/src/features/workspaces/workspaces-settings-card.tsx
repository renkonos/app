import type { Workspace } from "@renkonos/core";
import { Button } from "@renkonos/ui";
import { useRouter } from "@tanstack/react-router";
import { Boxes, Pencil, Plus } from "lucide-react";
import * as React from "react";
import { SettingsCard } from "~/components/settings-card";
import { useRootLoaderData } from "~/hooks/use-root-loader-data";
import { WorkspaceAvatar } from "./workspace-avatar";
import { WorkspaceCreateDialog } from "./workspace-create-dialog";
import { WorkspaceEditDialog } from "./workspace-edit-dialog";

type WorkspacesSettingsCardProps = {
  workspaces: Workspace[];
};

type WorkspaceRowProps = {
  workspace: Workspace;
  onEdit: () => void;
};

const WorkspaceRow = ({ workspace, onEdit }: WorkspaceRowProps) => (
  <div className="flex items-center justify-between gap-4 py-3">
    <div className="flex min-w-0 items-center gap-2.5">
      <WorkspaceAvatar
        id={workspace.id}
        name={workspace.name}
        className="size-7 border border-border/50"
      />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{workspace.name}</p>
        <p className="truncate font-mono text-[11px] text-muted-foreground">
          {workspace.id}
        </p>
      </div>
    </div>
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={`Edit ${workspace.name}`}
      onClick={onEdit}
    >
      <Pencil className="size-3.5" />
    </Button>
  </div>
);

export function WorkspacesSettingsCard({
  workspaces,
}: WorkspacesSettingsCardProps) {
  const router = useRouter();
  const [editTarget, setEditTarget] = React.useState<Workspace | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const { llmModels, settings } = useRootLoaderData();
  const defaultEmbeddingProvider =
    settings.inference.embeddingProvider ?? settings.inference.provider;
  const invalidate = () => {
    void router.invalidate();
  };

  return (
    <>
      <SettingsCard
        icon={Boxes}
        title="Workspaces"
        description="Registered isolation boundaries for artifacts, graphs, and chat."
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="size-3.5" aria-hidden />
            New workspace
          </Button>
        }
        contentClassName="divide-y divide-border/50"
      >
        {workspaces.map((w) => (
          <WorkspaceRow
            key={w.id}
            workspace={w}
            onEdit={() => setEditTarget(w)}
          />
        ))}
      </SettingsCard>

      <WorkspaceCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={invalidate}
        llmModels={llmModels}
        defaultEmbeddingProvider={defaultEmbeddingProvider}
      />

      <WorkspaceEditDialog
        workspace={editTarget}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
        onSaved={invalidate}
        llmModels={llmModels}
        defaultEmbeddingProvider={defaultEmbeddingProvider}
      />
    </>
  );
}
