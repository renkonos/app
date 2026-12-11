import type { McpClientConfig, Settings } from "@renkonos/core";
import {
  Button,
  cn,
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@renkonos/ui";
import { Plus, Server, Trash2 } from "lucide-react";
import { InlineEmpty } from "~/components/inline-empty";
import { SettingsCard } from "~/components/settings-card";
import {
  SETTINGS_CONTROL_CLASS,
  SETTINGS_CONTROL_INTERACTIVE_CLASS,
  SETTINGS_DESCRIPTION_CLASS,
  SETTINGS_LABEL_CLASS,
} from "./settings-styles";
import type { SettingsFormApi } from "./use-settings-form";

type McpClientsCardProps = {
  form: SettingsFormApi;
};

type McpClients = Settings["mcpClients"];

function nextClientId(existing: McpClients): string {
  let n = Object.keys(existing).length + 1;
  while (existing[`client-${n}`]) n++;
  return `client-${n}`;
}

const defaultConfig: McpClientConfig = {
  transport: "stdio",
  command: "",
  args: [],
  allowWrites: [],
};

function linesToRecord(text: string): Record<string, string> | undefined {
  const entries = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line): [string, string] => {
      const idx = line.indexOf("=");
      return idx === -1
        ? [line, ""]
        : [line.slice(0, idx), line.slice(idx + 1)];
    });
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

const recordToLines = (record: Record<string, string> | undefined): string =>
  Object.entries(record ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

const linesToArgs = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const csvToList = (text: string): string[] =>
  text
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

type StdioConfig = Extract<McpClientConfig, { transport: "stdio" }>;
type HttpConfig = Extract<McpClientConfig, { transport: "http" }>;

type TransportFieldsProps<T> = {
  config: T;
  onChange: (next: T) => void;
};

const StdioFields = ({
  config,
  onChange,
}: TransportFieldsProps<StdioConfig>) => (
  <div className="grid gap-3 sm:grid-cols-2">
    <Field>
      <FieldLabel className={SETTINGS_LABEL_CLASS}>Command</FieldLabel>
      <FieldContent>
        <Input
          value={config.command}
          onChange={(e) => onChange({ ...config, command: e.target.value })}
          placeholder="bunx"
          className={SETTINGS_CONTROL_CLASS}
        />
      </FieldContent>
    </Field>
    <Field>
      <FieldLabel className={SETTINGS_LABEL_CLASS}>
        Args (one per line)
      </FieldLabel>
      <FieldContent>
        <Textarea
          value={config.args.join("\n")}
          onChange={(e) =>
            onChange({ ...config, args: linesToArgs(e.target.value) })
          }
          placeholder={"shadcn@latest\nmcp"}
          rows={2}
          className={SETTINGS_CONTROL_CLASS}
        />
      </FieldContent>
    </Field>
    <Field className="sm:col-span-2">
      <FieldLabel className={SETTINGS_LABEL_CLASS}>
        Env (KEY=VALUE per line)
      </FieldLabel>
      <FieldContent>
        <Textarea
          value={recordToLines(config.env)}
          onChange={(e) =>
            onChange({ ...config, env: linesToRecord(e.target.value) })
          }
          rows={2}
          className={SETTINGS_CONTROL_CLASS}
        />
      </FieldContent>
    </Field>
  </div>
);

const HttpFields = ({ config, onChange }: TransportFieldsProps<HttpConfig>) => (
  <div className="grid gap-3 sm:grid-cols-2">
    <Field>
      <FieldLabel className={SETTINGS_LABEL_CLASS}>URL</FieldLabel>
      <FieldContent>
        <Input
          value={config.url}
          onChange={(e) => onChange({ ...config, url: e.target.value })}
          placeholder="http://mcp-server:8080/mcp"
          className={SETTINGS_CONTROL_CLASS}
        />
      </FieldContent>
    </Field>
    <Field>
      <FieldLabel className={SETTINGS_LABEL_CLASS}>
        Headers (KEY=VALUE per line)
      </FieldLabel>
      <FieldContent>
        <Textarea
          value={recordToLines(config.headers)}
          onChange={(e) =>
            onChange({ ...config, headers: linesToRecord(e.target.value) })
          }
          rows={2}
          className={SETTINGS_CONTROL_CLASS}
        />
      </FieldContent>
    </Field>
  </div>
);

type AllowWritesFieldProps = {
  config: McpClientConfig;
  onChange: (next: McpClientConfig) => void;
};

const AllowWritesField = ({ config, onChange }: AllowWritesFieldProps) => (
  <Field>
    <FieldLabel className={SETTINGS_LABEL_CLASS}>
      Allow writes (comma-separated tool names)
    </FieldLabel>
    <FieldContent>
      <Input
        value={config.allowWrites.join(", ")}
        onChange={(e) =>
          onChange({ ...config, allowWrites: csvToList(e.target.value) })
        }
        placeholder="create_component, delete_file"
        className={SETTINGS_CONTROL_CLASS}
      />
      <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
        Tools not listed here run read-only, regardless of what the server
        itself claims about them.
      </FieldDescription>
    </FieldContent>
  </Field>
);

type TransportSelectProps = {
  id: string;
  config: McpClientConfig;
  onChange: (next: McpClientConfig) => void;
  onRemove: () => void;
};

const ClientRowHeader = ({
  id,
  config,
  onChange,
  onRemove,
}: TransportSelectProps) => (
  <div className="flex items-center justify-between gap-2">
    <span className="font-mono text-xs text-foreground">{id}</span>
    <div className="flex items-center gap-2">
      <Select
        value={config.transport}
        onValueChange={(value) =>
          onChange(
            value === "stdio"
              ? {
                  transport: "stdio",
                  command: "",
                  args: [],
                  allowWrites: config.allowWrites,
                }
              : {
                  transport: "http",
                  url: "",
                  allowWrites: config.allowWrites,
                },
          )
        }
      >
        <SelectTrigger
          className={cn("w-28", SETTINGS_CONTROL_INTERACTIVE_CLASS)}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="stdio">stdio</SelectItem>
          <SelectItem value="http">http</SelectItem>
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`Remove ${id}`}
        onClick={onRemove}
      >
        <Trash2 />
      </Button>
    </div>
  </div>
);

type McpClientRowProps = {
  id: string;
  config: McpClientConfig;
  onChange: (next: McpClientConfig) => void;
  onRemove: () => void;
};

const McpClientRow = ({
  id,
  config,
  onChange,
  onRemove,
}: McpClientRowProps) => (
  <div className="space-y-3 rounded-md border border-border/50 bg-background p-4">
    <ClientRowHeader
      id={id}
      config={config}
      onChange={onChange}
      onRemove={onRemove}
    />
    {config.transport === "stdio" ? (
      <StdioFields config={config} onChange={onChange} />
    ) : (
      <HttpFields config={config} onChange={onChange} />
    )}
    <AllowWritesField config={config} onChange={onChange} />
  </div>
);

export const McpClientsCard = ({ form }: McpClientsCardProps) => (
  <SettingsCard
    icon={Server}
    title="MCP Servers"
    description="Connect the agent to external MCP servers. Configured tools become available in chat; only allow-listed tools may write."
  >
    <form.Field name="mcpClients">
      {(field) => {
        const clients = field.state.value;
        const ids = Object.keys(clients);
        return (
          <div className="space-y-3">
            {ids.length === 0 ? (
              <InlineEmpty className="py-4">
                No MCP servers configured.
              </InlineEmpty>
            ) : (
              ids.map((id) => (
                <McpClientRow
                  key={id}
                  id={id}
                  config={clients[id] as McpClientConfig}
                  onChange={(next) =>
                    field.handleChange({ ...clients, [id]: next })
                  }
                  onRemove={() => {
                    const { [id]: _removed, ...rest } = clients;
                    field.handleChange(rest);
                  }}
                />
              ))
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                field.handleChange({
                  ...clients,
                  [nextClientId(clients)]: defaultConfig,
                })
              }
            >
              <Plus className="size-3.5" aria-hidden />
              Add server
            </Button>
          </div>
        );
      }}
    </form.Field>
  </SettingsCard>
);
