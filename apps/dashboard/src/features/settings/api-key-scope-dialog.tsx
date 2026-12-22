// Subpath, not the package barrel: the barrel imports every executor (and so
// `@renkonos/storage`, and so `bun:sql`), which Vite would try to bundle for
// the browser. `tool-name` is a bare string-literal list with no imports.
import { TOOL_NAMES, type ToolName } from "@renkonos/agent-tools/tool-name";
import {
  Button,
  Checkbox,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Switch,
} from "@renkonos/ui";
import { ChevronRight } from "lucide-react";
import * as React from "react";
import {
  SETTINGS_CONTROL_CLASS,
  SETTINGS_LABEL_CLASS,
} from "./settings-styles";

/**
 * Tools grouped by their name's first segment (`artifact_*`, `graph_*`, …),
 * which is already how the registry is organized — so the picker needs no
 * second, hand-maintained taxonomy to drift out of sync with `TOOL_NAMES`.
 */
const TOOL_GROUPS: [string, ToolName[]][] = Object.entries(
  TOOL_NAMES.reduce<Record<string, ToolName[]>>((groups, tool) => {
    const key = tool.split("_")[0] ?? "other";
    groups[key] = [...(groups[key] ?? []), tool];
    return groups;
  }, {}),
).sort(([a], [b]) => a.localeCompare(b));

export type ApiKeyScopeDraft = {
  name: string;
  /** `null` = unrestricted. */
  allowedTools: string[] | null;
};

type ApiKeyScopeDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Absent when creating; the name field is hidden when editing. */
  mode: "create" | "edit";
  initial: ApiKeyScopeDraft;
  onSubmit: (draft: ApiKeyScopeDraft) => Promise<void>;
};

export function ApiKeyScopeDialog({
  open,
  onOpenChange,
  mode,
  initial,
  onSubmit,
}: ApiKeyScopeDialogProps) {
  const [name, setName] = React.useState(initial.name);
  const [allowedTools, setAllowedTools] = React.useState(initial.allowedTools);
  const [saving, setSaving] = React.useState(false);

  // Reopening for a different key must not show the previous one's scope.
  React.useEffect(() => {
    if (!open) return;
    setName(initial.name);
    setAllowedTools(initial.allowedTools);
  }, [open, initial.name, initial.allowedTools]);

  const unrestricted = allowedTools === null;
  const selected = new Set(allowedTools ?? []);

  const toggleTool = (tool: ToolName, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(tool);
    else next.delete(tool);
    setAllowedTools([...next]);
  };

  const submit = async () => {
    setSaving(true);
    try {
      await onSubmit({ name: name.trim(), allowedTools });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "create"
              ? "New API key"
              : `Tool access — ${initial.name}`}
          </DialogTitle>
          <DialogDescription>
            A key can call only the tools selected here. Full access matches the
            behaviour of the single shared key.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {mode === "create" ? (
            <div className="space-y-1.5">
              <div className={cn(SETTINGS_LABEL_CLASS, "text-primary")}>
                Name
              </div>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="ci-pipeline"
                className={SETTINGS_CONTROL_CLASS}
              />
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-4 rounded-md border border-border/50 px-3 py-2.5">
            <div className="space-y-0.5">
              <div className="text-sm">Full access</div>
              <p className="text-xs text-muted-foreground">
                Every tool, including future ones.
              </p>
            </div>
            <Switch
              checked={unrestricted}
              onCheckedChange={(checked) =>
                setAllowedTools(checked ? null : [])
              }
            />
          </div>

          {unrestricted ? null : (
            <ToolPicker selected={selected} onToggle={toggleTool} />
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving || (mode === "create" && name.trim() === "")}
            onClick={submit}
          >
            {mode === "create" ? "Create key" : "Save access"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ToolPickerProps = {
  selected: Set<string>;
  onToggle: (tool: ToolName, checked: boolean) => void;
};

type ToolPickerGroupProps = {
  group: string;
  tools: ToolName[];
  selected: Set<string>;
  onToggle: (tool: ToolName, checked: boolean) => void;
};

function ToolPickerGroup({
  group,
  tools,
  selected,
  onToggle,
}: ToolPickerGroupProps) {
  const [open, setOpen] = React.useState(false);
  const selectedCount = tools.filter((tool) => selected.has(tool)).length;

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-left"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
          aria-hidden
        />
        <span className={cn(SETTINGS_LABEL_CLASS, "text-muted-foreground")}>
          {group}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {selectedCount}/{tools.length}
        </span>
      </button>
      {open ? (
        <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {tools.map((tool) => (
            <label
              key={tool}
              htmlFor={`tool-${tool}`}
              className="flex cursor-pointer items-center gap-2 text-xs"
            >
              <Checkbox
                id={`tool-${tool}`}
                checked={selected.has(tool)}
                onCheckedChange={(checked) => onToggle(tool, checked === true)}
              />
              <span className="font-mono">{tool}</span>
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ToolPicker({ selected, onToggle }: ToolPickerProps) {
  return (
    <div className="space-y-4">
      {TOOL_GROUPS.map(([group, tools]) => (
        <ToolPickerGroup
          key={group}
          group={group}
          tools={tools}
          selected={selected}
          onToggle={onToggle}
        />
      ))}
    </div>
  );
}
