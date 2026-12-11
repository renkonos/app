import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
  cn,
} from "@renkonos/ui";
import { useNavigate } from "@tanstack/react-router";
import { Command as CommandIcon, Plus } from "lucide-react";
import * as React from "react";
import { NAV_ITEMS, SETTINGS_NAV_ITEM } from "~/layout/shell/nav-items";
import { useAppState } from "~/providers/app-state";

type NavigateFn = ReturnType<typeof useNavigate>;

type CommandGroupsProps = {
  workspaceId: string;
  navigate: NavigateFn;
  runCommand: (command: () => void) => void;
};

const NavigationGroup = ({
  workspaceId,
  navigate,
  runCommand,
}: CommandGroupsProps) => (
  <CommandGroup heading="Navigation">
    {NAV_ITEMS.map((item) => {
      const Icon = item.icon;
      return (
        <CommandItem
          key={item.to}
          onSelect={() =>
            runCommand(() => navigate({ to: item.to, params: { workspaceId } }))
          }
        >
          <Icon className="mr-2 size-4" aria-hidden />
          <span>{item.label}</span>
        </CommandItem>
      );
    })}
    <CommandItem
      onSelect={() =>
        runCommand(() =>
          navigate({
            to: "/w/$workspaceId/ingestion",
            params: { workspaceId },
          }),
        )
      }
    >
      <Plus className="mr-2 size-4" aria-hidden />
      <span>Add source</span>
    </CommandItem>
  </CommandGroup>
);

const SettingsGroup = ({
  workspaceId,
  navigate,
  runCommand,
}: CommandGroupsProps) => {
  const SettingsIcon = SETTINGS_NAV_ITEM.icon;
  return (
    <CommandGroup heading="Settings">
      <CommandItem
        onSelect={() =>
          runCommand(() =>
            navigate({
              to: SETTINGS_NAV_ITEM.to,
              params: { workspaceId },
            }),
          )
        }
      >
        <SettingsIcon className="mr-2 size-4" aria-hidden />
        <span>{SETTINGS_NAV_ITEM.label}</span>
        <CommandShortcut>⌘S</CommandShortcut>
      </CommandItem>
    </CommandGroup>
  );
};

type CommandPaletteTriggerProps = {
  onOpen: () => void;
};

const CommandPaletteTrigger = ({ onOpen }: CommandPaletteTriggerProps) => (
  <button
    type="button"
    onClick={onOpen}
    aria-label="Open command palette"
    aria-haspopup="dialog"
    aria-keyshortcuts="Meta+K Control+K"
    className={cn(
      "group flex h-8 items-center gap-2 rounded-md border border-sidebar-border bg-background/50 px-2 text-xs text-muted-foreground transition-colors",
      [
        "hover:border-border hover:bg-sidebar-accent",
        "hover:text-sidebar-accent-foreground",
      ],
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
    )}
  >
    <CommandIcon className="size-3.5 shrink-0" aria-hidden />
    <span className="hidden min-w-0 truncate md:inline">Jump to…</span>
    <kbd className="pointer-events-none hidden h-5 shrink-0 select-none items-center gap-0.5 rounded border border-border/60 bg-background/80 px-1.5 font-mono text-[11px] font-medium text-muted-foreground md:inline-flex">
      ⌘K
    </kbd>
  </button>
);

export function CommandMenu() {
  const [open, setOpen] = React.useState(false);
  const navigate = useNavigate();
  const { workspaceId } = useAppState();

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };

    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  const runCommand = React.useCallback((command: () => void) => {
    setOpen(false);
    command();
  }, []);

  return (
    <>
      <CommandPaletteTrigger onOpen={() => setOpen(true)} />
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Jump to a page or run a command…" />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          <NavigationGroup
            workspaceId={workspaceId}
            navigate={navigate}
            runCommand={runCommand}
          />
          <CommandSeparator />
          <SettingsGroup
            workspaceId={workspaceId}
            navigate={navigate}
            runCommand={runCommand}
          />
        </CommandList>
      </CommandDialog>
    </>
  );
}
