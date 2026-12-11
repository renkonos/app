import type { Workspace } from "@renkonos/core";
import { DropdownMenu, DropdownMenuTrigger } from "@renkonos/ui";
import { useRouter } from "@tanstack/react-router";
import * as React from "react";
import { useRootLoaderData } from "~/hooks/use-root-loader-data";
import { useWorkspaceSwitcherActions } from "./use-workspace-switcher-actions";
import { WorkspaceCreateDialog } from "./workspace-create-dialog";
import { WorkspaceEditDialog } from "./workspace-edit-dialog";
import { WorkspaceSwitcherMenu } from "./workspace-switcher-menu";
import { WorkspaceSwitcherTrigger } from "./workspace-switcher-trigger";

type WorkspaceSwitcherProps = {
  workspaces: Workspace[];
  align?: "start" | "end";
  className?: string;
  triggerClassName?: string;
  variant?: "header" | "sidebar";
};

function duplicateNameIds(workspaces: Workspace[]): Set<string> {
  const counts = new Map<string, number>();
  for (const w of workspaces) {
    counts.set(
      w.name.trim().toLowerCase(),
      (counts.get(w.name.trim().toLowerCase()) ?? 0) + 1,
    );
  }
  return new Set(
    workspaces
      .filter((w) => (counts.get(w.name.trim().toLowerCase()) ?? 0) > 1)
      .map((w) => w.id),
  );
}

const shortId = (id: string): string => id.slice(0, 8);

export function WorkspaceSwitcher({
  workspaces,
  align = "end",
  className,
  triggerClassName,
  variant = "header",
}: WorkspaceSwitcherProps) {
  const dupes = React.useMemo(() => duplicateNameIds(workspaces), [workspaces]);
  const actions = useWorkspaceSwitcherActions();
  const { llmModels, settings } = useRootLoaderData();
  const router = useRouter();
  const defaultEmbeddingProvider =
    settings.inference.embeddingProvider ?? settings.inference.provider;
  const active = workspaces.find((w) => w.id === actions.workspaceId);
  const displayLabel = active?.name ?? shortId(actions.workspaceId);

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          render={
            <WorkspaceSwitcherTrigger
              label={displayLabel}
              workspaceId={actions.workspaceId}
              variant={variant}
              className={triggerClassName}
            />
          }
        />
        <WorkspaceSwitcherMenu
          workspaces={workspaces}
          workspaceId={actions.workspaceId}
          duplicateIds={dupes}
          align={align}
          className={className}
          onSelect={(id) => actions.setWorkspaceId(id)}
          onEdit={actions.openEdit}
          onCreate={() => actions.setCreateOpen(true)}
        />
      </DropdownMenu>

      <WorkspaceCreateDialog
        open={actions.createOpen}
        onOpenChange={actions.setCreateOpen}
        onCreated={(id) => actions.setWorkspaceId(id)}
        llmModels={llmModels}
        defaultEmbeddingProvider={defaultEmbeddingProvider}
      />
      <WorkspaceEditDialog
        workspace={actions.editTarget}
        onOpenChange={(open) => {
          if (!open) actions.setEditTarget(null);
        }}
        onSaved={() => {
          void router.invalidate();
        }}
        llmModels={llmModels}
        defaultEmbeddingProvider={defaultEmbeddingProvider}
      />
    </>
  );
}
