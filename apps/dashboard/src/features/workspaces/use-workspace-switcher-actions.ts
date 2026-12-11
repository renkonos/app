import { useAppState } from "~/providers/app-state";
import { useWorkspaceSwitcherDialogState } from "./use-workspace-switcher-dialog-state";

export function useWorkspaceSwitcherActions() {
  const { workspaceId, setWorkspaceId } = useAppState();
  const dialog = useWorkspaceSwitcherDialogState();
  return { workspaceId, setWorkspaceId, ...dialog };
}
