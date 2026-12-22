import { cn, Switch } from "@renkonos/ui";
import { ChevronRight, Wrench } from "lucide-react";
import type { MouseEvent } from "react";
import { SettingsCard } from "~/components/settings-card";
import type { AgentToolSummary } from "~/server/services/agent-tools";
import { SETTINGS_LABEL_CLASS } from "./settings-styles";
import type { SettingsFormApi } from "./use-settings-form";

/** Keep group Switch from toggling the parent `<details>`. */
function suppressDetailsToggle(event: MouseEvent) {
  event.preventDefault();
}

type AgentToolsCardProps = {
  form: SettingsFormApi;
  /**
   * Names + one-line summaries, resolved in the route loader. Kept out of the
   * component so the executor registry (and `@renkonos/storage` behind it)
   * never reaches the browser bundle.
   */
  tools: AgentToolSummary[];
};

type ToolGroup = {
  prefix: string;
  tools: AgentToolSummary[];
};

/**
 * Group by first `_` segment (`artifact_*`, `graph_*`, …) — same taxonomy as
 * the API key scope picker, derived from names so it can't drift.
 */
function groupToolsByPrefix(tools: AgentToolSummary[]): ToolGroup[] {
  const groups = new Map<string, AgentToolSummary[]>();
  for (const tool of tools) {
    const prefix = tool.name.split("_")[0] ?? "other";
    const bucket = groups.get(prefix);
    if (bucket) bucket.push(tool);
    else groups.set(prefix, [tool]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([prefix, groupTools]) => ({ prefix, tools: groupTools }));
}

type GroupEnablement = {
  allEnabled: boolean;
  noneEnabled: boolean;
  enabledCount: number;
  names: string[];
};

function groupEnablement(
  group: ToolGroup,
  disabled: Set<string>,
): GroupEnablement {
  const names = group.tools.map((tool) => tool.name);
  const enabledCount = names.filter((name) => !disabled.has(name)).length;
  return {
    names,
    enabledCount,
    allEnabled: enabledCount === names.length,
    noneEnabled: enabledCount === 0,
  };
}

type AgentToolGroupProps = {
  group: ToolGroup;
  disabled: Set<string>;
  onSetEnabled: (tool: string, enabled: boolean) => void;
  onSetGroupEnabled: (names: string[], enabled: boolean) => void;
};

function AgentToolGroup({
  group,
  disabled,
  onSetEnabled,
  onSetGroupEnabled,
}: AgentToolGroupProps) {
  const { allEnabled, noneEnabled, names, enabledCount } = groupEnablement(
    group,
    disabled,
  );
  const mixed = !allEnabled && !noneEnabled;

  return (
    <details className="group overflow-hidden rounded-md border border-border/50">
      <summary
        className={cn(
          "flex cursor-pointer list-none items-center justify-between gap-6 bg-muted/40 px-3 py-2.5",
          "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          "[&::-webkit-details-marker]:hidden",
          "group-open:rounded-b-none group-open:border-b group-open:border-border/50",
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
            aria-hidden
          />
          <span
            className={cn(SETTINGS_LABEL_CLASS, "font-medium text-primary")}
          >
            {group.prefix}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {enabledCount}/{names.length}
          </span>
        </span>
        <Switch
          checked={allEnabled}
          onCheckedChange={(enabled) => onSetGroupEnabled(names, enabled)}
          onClick={suppressDetailsToggle}
          aria-label={`Enable all ${group.prefix} tools`}
          className={cn(mixed && "opacity-60")}
        />
      </summary>
      <div className="divide-y divide-border/50 px-3">
        {group.tools.map((tool) => (
          <AgentToolRow
            key={tool.name}
            tool={tool}
            enabled={!disabled.has(tool.name)}
            onChange={(enabled) => onSetEnabled(tool.name, enabled)}
          />
        ))}
      </div>
    </details>
  );
}

/**
 * Which tools the in-app chat agent may call.
 *
 * Stored as an opt-out list (`agent.disabledTools`) so a capability added in a
 * later release is available without anyone re-visiting this page. MCP clients
 * are unaffected — their access is per issued API key.
 */
export const AgentToolsCard = ({ form, tools }: AgentToolsCardProps) => (
  <SettingsCard
    icon={Wrench}
    title="Agent Tools"
    description="Tools available to the in-app chat agent. Switching one off removes it from the model's view entirely for the next turn."
  >
    <form.Field name="agent.disabledTools">
      {(field) => {
        const disabled = new Set<string>(field.state.value ?? []);
        const setEnabled = (tool: string, enabled: boolean) => {
          const next = new Set(disabled);
          if (enabled) next.delete(tool);
          else next.add(tool);
          field.handleChange([...next]);
        };
        const setGroupEnabled = (names: string[], enabled: boolean) => {
          const next = new Set(disabled);
          for (const name of names) {
            if (enabled) next.delete(name);
            else next.add(name);
          }
          field.handleChange([...next]);
        };

        return (
          <div className="space-y-4">
            {groupToolsByPrefix(tools).map((group) => (
              <AgentToolGroup
                key={group.prefix}
                group={group}
                disabled={disabled}
                onSetEnabled={setEnabled}
                onSetGroupEnabled={setGroupEnabled}
              />
            ))}
          </div>
        );
      }}
    </form.Field>
  </SettingsCard>
);

type AgentToolRowProps = {
  tool: AgentToolSummary;
  enabled: boolean;
  onChange: (enabled: boolean) => void;
};

function AgentToolRow({ tool, enabled, onChange }: AgentToolRowProps) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div className="min-w-0 space-y-0.5">
        <div className="font-mono text-xs">{tool.name}</div>
        <p className="line-clamp-2 text-xs text-muted-foreground">
          {tool.summary}
        </p>
      </div>
      <Switch
        checked={enabled}
        onCheckedChange={onChange}
        aria-label={`Enable ${tool.name}`}
      />
    </div>
  );
}
