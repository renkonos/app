import type { Workspace } from "@renkonos/core";
import {
  cn,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@renkonos/ui";
import { AlertTriangle, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { WorkspaceAvatar } from "./workspace-avatar";

type WorkspaceSwitcherMenuProps = {
  workspaces: Workspace[];
  workspaceId: string;
  duplicateIds: Set<string>;
  align?: "start" | "end";
  className?: string;
  onSelect: (id: string, name: string) => void;
  onEdit: (workspace: Workspace) => void;
  onCreate: () => void;
};

const shortId = (id: string): string => id.slice(0, 8);

export const WorkspaceSwitcherMenu = ({
  workspaces,
  workspaceId,
  duplicateIds,
  align = "end",
  className,
  onSelect,
  onEdit,
  onCreate,
}: WorkspaceSwitcherMenuProps) => (
  <DropdownMenuContent
    align={align}
    className={cn("min-w-56 glass", className)}
  >
    <div className="px-2 py-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
      Workspaces
    </div>
    {workspaces.length === 0 ? (
      <DropdownMenuItem disabled>No workspaces</DropdownMenuItem>
    ) : (
      workspaces.map((w) => {
        const isActive = w.id === workspaceId;
        const isDupe = duplicateIds.has(w.id);
        return (
          <DropdownMenuItem
            key={w.id}
            className={cn(
              "cursor-pointer font-mono text-xs gap-2 pl-1.5",
              isActive && "bg-primary/10 font-bold text-primary",
            )}
            onClick={() => {
              if (!isActive) {
                onSelect(w.id, w.name);
                toast.success(`Switched to workspace: ${w.name}`);
              }
            }}
          >
            <WorkspaceAvatar id={w.id} name={w.name} className="size-5" />
            <span className="truncate">{w.name}</span>
            {isDupe ? (
              <AlertTriangle
                className="size-3.5 shrink-0 text-amber-500"
                aria-label="Duplicate workspace name"
              />
            ) : null}
            {isDupe ? (
              <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                {shortId(w.id)}
              </span>
            ) : null}
            <button
              type="button"
              className="ml-auto rounded p-0.5 hover:bg-muted"
              aria-label={`Edit ${w.name}`}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onEdit(w);
              }}
            >
              <Pencil className="size-3 opacity-60" />
            </button>
          </DropdownMenuItem>
        );
      })
    )}
    <DropdownMenuSeparator />
    <DropdownMenuItem
      className="cursor-pointer gap-2 font-mono text-xs"
      onClick={onCreate}
    >
      <Plus className="size-3.5" />
      New workspace
    </DropdownMenuItem>
  </DropdownMenuContent>
);
