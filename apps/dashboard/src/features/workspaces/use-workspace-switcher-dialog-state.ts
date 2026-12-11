import type { Workspace } from "@renkonos/core";
import * as React from "react";

export function useWorkspaceSwitcherDialogState() {
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editTarget, setEditTarget] = React.useState<Workspace | null>(null);

  return {
    createOpen,
    setCreateOpen,
    editTarget,
    setEditTarget,
    openEdit: setEditTarget,
  };
}
