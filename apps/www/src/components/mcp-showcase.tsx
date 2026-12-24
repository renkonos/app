import tw from "@styled-cva/react";
import { Fragment, useState } from "react";
import { TOOL_COUNT, TOOL_GROUPS } from "../content/landing";
import { CLIENT_CONFIGS, type ClientConfig } from "../content/mcp-clients";
import { AgentLogo } from "./agent-logos";
import { CopyButton } from "./copy-button";
import { TabButton } from "./tab-button";

const TabLabel = tw.span("", { variants: { $collapsed: "sr-only" } });

const LineText = tw.dd("", {
  variants: {
    $mono: {
      true: "font-mono text-xs text-foreground/90",
      false: "text-sm text-foreground",
    },
  },
  defaultVariants: { $mono: false },
});

type TranscriptLine = {
  who: string;
  text: string;
  mono?: boolean;
  note?: string;
};

type SnippetProps = {
  config: ClientConfig;
};

type ConfigCardProps = {
  config: ClientConfig;
  onSelect: (id: string) => void;
};

const TRANSCRIPT: readonly TranscriptLine[] = [
  { who: "you", text: "What did we decide about billing?" },
  {
    who: "tool",
    text: 'memory_search  query: "billing decision"',
    mono: true,
    note: "read-only",
  },
  {
    who: "result",
    text: "2 passages · Product sync — February 3, passage 5",
    mono: true,
  },
  {
    who: "agent",
    text: "Priya moved billing to Stripe at the February 3 sync: one provider for invoicing in 40 currencies. [1]",
  },
];

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The snippet with the values to replace underlined, so they are not missed. */
const Snippet = ({ config }: SnippetProps) => {
  const pattern = new RegExp(
    `(${config.placeholders.map(escapeRegExp).join("|")})`,
  );
  const parts = config.snippet.split(pattern);
  return (
    <pre className="overflow-x-auto p-5 font-mono text-xs leading-relaxed text-foreground/90">
      <code>
        {parts.map((part, i) =>
          config.placeholders.includes(part) ? (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: split output is positional and static.
              key={i}
              className="text-foreground underline decoration-muted-foreground decoration-dashed underline-offset-4"
            >
              {part}
            </span>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: split output is positional and static.
            <Fragment key={i}>{part}</Fragment>
          ),
        )}
      </code>
    </pre>
  );
};

const ToolSurface = () => (
  <dl className="flex flex-col divide-y divide-border/50 border-y border-border/50">
    {TOOL_GROUPS.map((group) => (
      <div
        key={group.name}
        className="grid grid-cols-[9.5rem_1fr] items-baseline gap-4 py-3"
      >
        <dt className="flex items-baseline gap-2 font-mono text-xs text-foreground">
          {group.name}
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {group.count}
          </span>
        </dt>
        <dd className="text-sm text-muted-foreground">{group.summary}</dd>
      </div>
    ))}
  </dl>
);

const ConfigCard = ({ config, onSelect }: ConfigCardProps) => (
  <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
    <div className="border-b border-border/50">
      <div className="flex min-w-0 overflow-x-auto px-2">
        {CLIENT_CONFIGS.map((item) => (
          <TabButton
            key={item.id}
            active={item.id === config.id}
            title={item.label}
            onSelect={() => onSelect(item.id)}
          >
            <AgentLogo id={item.logo} className="size-4" />
            <TabLabel $collapsed={item.id !== config.id}>{item.label}</TabLabel>
          </TabButton>
        ))}
      </div>
    </div>
    <div className="flex items-center justify-between gap-2 border-b border-border/50 py-1 pr-3 pl-5">
      <p className="truncate font-mono text-[11px] text-muted-foreground">
        {config.file}
      </p>
      <CopyButton value={config.snippet} />
    </div>
    <Snippet config={config} />
  </div>
);

const Transcript = ({ config }: SnippetProps) => (
  <div className="flex flex-col gap-3 rounded-lg border border-border/70 px-5 py-4">
    <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
      <AgentLogo id={config.logo} className="size-3" />
      What {config.agent} sees
    </p>
    <dl className="flex flex-col gap-2.5">
      {TRANSCRIPT.map((line) => (
        <div
          key={line.who}
          className="grid grid-cols-[3.75rem_1fr] items-baseline gap-3"
        >
          <dt className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            {line.who}
          </dt>
          <LineText $mono={line.mono}>
            {line.text}
            {line.note ? (
              <span className="ml-2 rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground ring-1 ring-border">
                {line.note}
              </span>
            ) : null}
          </LineText>
        </div>
      ))}
    </dl>
  </div>
);

export const McpShowcase = () => {
  const [clientId, setClientId] = useState(CLIENT_CONFIGS[0].id);
  const config =
    CLIENT_CONFIGS.find((item) => item.id === clientId) ?? CLIENT_CONFIGS[0];

  return (
    <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-14">
      <div className="flex min-w-0 flex-col gap-8 lg:col-span-5">
        <div className="flex flex-col gap-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            MCP
          </p>
          <h2 className="font-display text-3xl leading-tight font-medium tracking-tight text-balance sm:text-4xl">
            Plug into any agent.
          </h2>
          <p className="max-w-md text-base leading-relaxed text-muted-foreground">
            RenkonOS speaks the Model Context Protocol, so Claude Code, Codex,
            Claude Desktop, and any other MCP client can remember, search, and
            cite from the same memory. {TOOL_COUNT} tools, each annotated as
            read-only or write, so your host can ask before anything changes.
          </p>
        </div>
        <ToolSurface />
      </div>
      <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-24 lg:col-span-7">
        <ConfigCard config={config} onSelect={setClientId} />
        <Transcript config={config} />
      </div>
    </div>
  );
};
