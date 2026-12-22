import {
  Button,
  CodeBlock,
  CodeBlockCode,
  cn,
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@renkonos/ui";
import { useQuery } from "@tanstack/react-query";
import { Cable, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { CopyButton } from "~/components/copy-button";
import { SettingsCard } from "~/components/settings-card";
import { getHostAddresses } from "~/server/services/host-addresses";
import { SecretInput } from "./secret-input";
import { SettingsRow } from "./settings-row";
import {
  SETTINGS_DESCRIPTION_CLASS,
  SETTINGS_LABEL_CLASS,
} from "./settings-styles";
import type { SettingsFormApi } from "./use-settings-form";

type McpAccessCardProps = {
  form: SettingsFormApi;
};

type SnippetProps = {
  title: string;
  text: string;
  copyText: string;
  language: string;
};

type TokenFieldProps = {
  form: SettingsFormApi;
  reveal: boolean;
  onToggleReveal: () => void;
};

/** `rcos_` + 24 random bytes, base64url — copy-paste safe in headers/JSON. */
function generateClientToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const b64 = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  return `rcos_${b64}`;
}

const LOOPBACK = "127.0.0.1";

const mcpEndpoint = (port: number | undefined, host: string) =>
  `http://${host}:${port ?? 4861}/mcp`;

/**
 * Hosts the endpoint can be addressed by: loopback, the hostname the browser
 * reached the dashboard on (covers docker, where the server only sees the
 * container's address), and the machine's own LAN IPv4s. Defaults to the
 * browser's host when it isn't loopback — proven reachable from this client.
 */
function useEndpointHosts() {
  const [browserHost, setBrowserHost] = useState<string | null>(null);
  useEffect(() => {
    const { hostname } = window.location;
    setBrowserHost(
      hostname === "localhost" || hostname === LOOPBACK ? null : hostname,
    );
  }, []);
  const { data } = useQuery({
    queryKey: ["host-addresses"],
    queryFn: () => getHostAddresses(),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const hosts = [
    ...new Set([
      LOOPBACK,
      ...(browserHost ? [browserHost] : []),
      ...(data?.lanIps ?? []),
    ]),
  ];
  return { hosts, defaultHost: browserHost ?? LOOPBACK };
}

type HostChipsProps = {
  hosts: string[];
  selected: string;
  onSelect: (host: string) => void;
};

const HostChips = ({ hosts, selected, onSelect }: HostChipsProps) => (
  <div className="flex flex-wrap gap-1.5">
    {hosts.map((host) => (
      <button
        key={host}
        type="button"
        onClick={() => onSelect(host)}
        aria-pressed={host === selected}
        className={cn(
          "rounded-md border px-2.5 py-0.5 font-mono text-[11px] transition-colors",
          host === selected
            ? "border-primary/60 bg-primary/10 text-foreground"
            : "border-border/50 text-muted-foreground hover:text-foreground",
        )}
      >
        {host}
      </button>
    ))}
  </div>
);

const claudeCodeSnippet = (endpoint: string, key: string) =>
  `claude mcp add --transport http renkonos ${endpoint} --header "X-API-Key: ${key}"`;

const jsonConfigSnippet = (endpoint: string, key: string) =>
  JSON.stringify(
    {
      mcpServers: {
        renkonos: {
          type: "http",
          url: endpoint,
          headers: { "X-API-Key": key },
        },
      },
    },
    null,
    2,
  );

const Snippet = ({ title, text, copyText, language }: SnippetProps) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between gap-2">
      <span className={cn(SETTINGS_LABEL_CLASS, "text-muted-foreground")}>
        {title}
      </span>
      <CopyButton value={copyText} label={title} />
    </div>
    <CodeBlock className="rounded-md border-border/50">
      <CodeBlockCode
        code={text}
        language={language}
        className="text-xs [&>pre]:px-3 [&>pre]:py-3"
      />
    </CodeBlock>
  </div>
);

const ClientTokenField = ({
  form,
  reveal,
  onToggleReveal,
}: TokenFieldProps) => (
  <form.Field name="apiKey">
    {(field) => (
      <Field>
        <FieldLabel htmlFor={field.name} className={SETTINGS_LABEL_CLASS}>
          API Key
        </FieldLabel>
        <FieldContent>
          <div className="flex items-center gap-2">
            <SecretInput
              id={field.name}
              name={field.name}
              value={field.state.value ?? ""}
              reveal={reveal}
              onToggleReveal={onToggleReveal}
              onChange={(raw) => field.handleChange(raw || undefined)}
              trailing={
                field.state.value ? (
                  <CopyButton value={field.state.value} label="API key" />
                ) : null
              }
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => field.handleChange(generateClientToken())}
            >
              <RefreshCw className="size-3.5" aria-hidden /> Generate
            </Button>
          </div>
          <FieldDescription className={SETTINGS_DESCRIPTION_CLASS}>
            Clients send this as the <code>X-API-Key</code> header. The MCP
            server reads it at startup — restart it after saving.{" "}
            <code>RENKONOS_API_KEY</code> in the environment overrides this
            value.
          </FieldDescription>
        </FieldContent>
      </Field>
    )}
  </form.Field>
);

export function McpAccessCard({ form }: McpAccessCardProps) {
  const [reveal, setReveal] = useState(false);
  const { hosts, defaultHost } = useEndpointHosts();
  const [hostChoice, setHostChoice] = useState<string | null>(null);
  const host = hostChoice ?? defaultHost;

  return (
    <SettingsCard
      icon={Cable}
      title="MCP Access"
      description="Connect MCP clients (Claude Code, Claude Desktop, Cursor, Gemini CLI) to this RenkonOS instance."
    >
      <form.Subscribe
        selector={(state) =>
          [state.values.mcpPort, state.values.apiKey] as const
        }
      >
        {([mcpPort, apiKey]) => (
          <McpAccessRows
            form={form}
            endpoint={mcpEndpoint(mcpPort, host)}
            hosts={hosts}
            host={host}
            onSelectHost={setHostChoice}
            apiKey={apiKey}
            reveal={reveal}
            onToggleReveal={() => setReveal((v) => !v)}
          />
        )}
      </form.Subscribe>
    </SettingsCard>
  );
}

type McpAccessRowsProps = {
  form: SettingsFormApi;
  endpoint: string;
  hosts: string[];
  host: string;
  onSelectHost: (host: string) => void;
  apiKey: string | undefined;
  reveal: boolean;
  onToggleReveal: () => void;
};

function McpAccessRows({
  form,
  endpoint,
  hosts,
  host,
  onSelectHost,
  apiKey,
  reveal,
  onToggleReveal,
}: McpAccessRowsProps) {
  // Snippets embed the real key only while revealed; copy always gets it.
  const shownKey = apiKey ? (reveal ? apiKey : "••••••••••••") : "<api-key>";
  const copyKey = apiKey ?? "<api-key>";
  return (
    <div className="divide-y divide-border/50">
      <SettingsRow
        name="Endpoint"
        blurb="Streamable HTTP endpoint served by the MCP server."
      >
        <div className="flex min-h-8 flex-wrap items-center gap-1 text-xs">
          <div className="mb-1 w-full">
            <HostChips hosts={hosts} selected={host} onSelect={onSelectHost} />
          </div>
          <code className="rounded bg-background px-2 py-1 font-mono text-foreground">
            {endpoint}
          </code>
          <CopyButton value={endpoint} label="endpoint URL" />
          <span className="w-full text-muted-foreground">
            Requires the MCP server running with a non-stdio transport (docker
            compose does this). Non-loopback hosts need the server bound to{" "}
            <code>0.0.0.0</code> — compose sets <code>MCP_BIND_HOST</code>,
            bare-metal runs must export it. Scope requests to a workspace with
            an optional <code>X-Workspace-Id</code> header.
          </span>
        </div>
      </SettingsRow>
      <SettingsRow
        name="Client token"
        blurb="Shared secret MCP clients must present on every request."
      >
        <ClientTokenField
          form={form}
          reveal={reveal}
          onToggleReveal={onToggleReveal}
        />
      </SettingsRow>
      <SettingsRow
        name="Connect a client"
        blurb="Paste-ready configuration using the endpoint and token above."
      >
        <div className="min-w-0 space-y-4">
          <Snippet
            title="Claude Code"
            text={claudeCodeSnippet(endpoint, shownKey)}
            copyText={claudeCodeSnippet(endpoint, copyKey)}
            language="bash"
          />
          <Snippet
            title="JSON (Claude Desktop / Cursor / Gemini CLI)"
            text={jsonConfigSnippet(endpoint, shownKey)}
            copyText={jsonConfigSnippet(endpoint, copyKey)}
            language="json"
          />
        </div>
      </SettingsRow>
    </div>
  );
}
