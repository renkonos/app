import { CLIENT_CONFIGS } from "../content/mcp-clients";
import { AgentLogo } from "./agent-logos";

/** Named agents only; the raw HTTP entry is a transport, not a client. */
const AGENTS = CLIENT_CONFIGS.filter((client) => client.logo !== "mcp");

/** The agents RenkonOS ships a config for, read off the MCP client list. */
export const WorksWith = () => (
  <div className="flex flex-col gap-2.5">
    <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
      Works with
    </p>
    <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground">
      {AGENTS.map((agent) => (
        <li key={agent.id} className="flex items-center gap-1.5">
          <AgentLogo id={agent.logo} />
          {agent.label}
        </li>
      ))}
      <li>and any MCP client</li>
    </ul>
  </div>
);
