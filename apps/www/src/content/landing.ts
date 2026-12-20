/**
 * Landing copy below the hero. The examples follow one sample team workspace
 * (an outage review, a product sync, a ticket) so every section can point at
 * the same documents.
 */
import { MCP_ONLY, TOOL_NAMES } from "@renkonos/agent-tools/tool-name";

export type JourneyStepId = "ingest" | "index" | "link" | "date" | "recall";

export type JourneyStep = {
  id: JourneyStepId;
  name: string;
  figure: string;
  body: string;
  sample: string;
};

/** What happens to one document, from upload to a cited answer. */
export const DOCUMENT_JOURNEY: readonly JourneyStep[] = [
  {
    id: "ingest",
    name: "Ingest",
    figure: "Notes, a PDF and a web page flowing into one workspace",
    body: "Notes, PDFs, web pages, and git repos go in as they are.",
    sample: "incident-review-mar-14.md",
  },
  {
    id: "index",
    name: "Index",
    figure:
      "A document split into passages, one passage embedded as a vector and indexed by keywords",
    body: "Split into passages, embedded for meaning and indexed for keywords.",
    sample: "9 passages · vectors · keywords",
  },
  {
    id: "link",
    name: "Link",
    figure:
      "The outage linked to Acme and Fernhill, the link tied to passage 3 of 9",
    body: "The people, projects, and decisions it mentions become a graph, every link tied to its passage.",
    sample: "Outage, Mar 14 → affected → Acme Logistics",
  },
  {
    id: "date",
    name: "Date",
    figure:
      "A timeline: Alex owned billing until February, Priya since; an asOf marker in March lands on Priya",
    body: "Links remember when they were true, so you can ask who owned billing in March, not just today.",
    sample: "asOf: 2026-03-15",
  },
  {
    id: "recall",
    name: "Recall",
    figure:
      "A memory_search call returning an answer that cites passage 3 of the incident review",
    body: "Your agent asks over MCP and gets an answer that cites the passage.",
    sample: "memory_search → passage 3 of 9",
  },
];

export type SearchArm = {
  name: string;
  method: string;
  score: number;
};

export type GraphLink = {
  from: string;
  relation: string;
  to: string;
  /** Up to two faint neighbours drawn around each end, for context. */
  fromNeighbors: readonly string[];
  toNeighbors: readonly string[];
};

export type Passage = {
  title: string;
  kind: string;
  location: string;
  before: string;
  cited: string;
  after: string;
};

export type Trace = {
  id: string;
  question: string;
  arms: readonly SearchArm[];
  link: GraphLink;
  passage: Passage;
  answer: string;
};

export const TRACES: readonly Trace[] = [
  {
    id: "outage",
    question: "Which customers were hit by the March 14 outage?",
    arms: [
      { name: "Meaning", method: "vector", score: 0.91 },
      { name: "Keywords", method: "bm25", score: 0.74 },
      { name: "Connections", method: "graph", score: 0.96 },
    ],
    link: {
      from: "Outage, Mar 14",
      relation: "affected",
      to: "Acme Logistics",
      fromNeighbors: ["Fernhill", "Birchwood Health"],
      toNeighbors: ["Mobile 3.2", "Night dispatch"],
    },
    passage: {
      title: "Incident review — March 14",
      kind: "Doc",
      location: "passage 3 of 9",
      before: "Checkout errors affected ",
      cited: "Acme Logistics, Fernhill, and Birchwood Health",
      after: " for 47 minutes, until the 14:32 rollback.",
    },
    answer:
      "Acme Logistics, Fernhill, and Birchwood Health, for 47 minutes until the rollback.",
  },
  {
    id: "billing",
    question: "Who decided to move billing to Stripe, and why?",
    arms: [
      { name: "Meaning", method: "vector", score: 0.88 },
      { name: "Keywords", method: "bm25", score: 0.81 },
      { name: "Connections", method: "graph", score: 0.93 },
    ],
    link: {
      from: "Priya Nair",
      relation: "decided",
      to: "Billing on Stripe",
      fromNeighbors: ["Product sync", "Finance"],
      toNeighbors: ["40 currencies", "EU invoicing"],
    },
    passage: {
      title: "Product sync — February 3",
      kind: "Meeting notes",
      location: "passage 5 of 12",
      before: "Priya made the call to move billing to Stripe: ",
      cited: "one provider for invoicing in 40 currencies",
      after: ", instead of a second processor for the EU.",
    },
    answer:
      "Priya Nair, at the February 3 product sync: one provider for invoicing in 40 currencies.",
  },
  {
    id: "release",
    question: "What is blocking the mobile 3.2 release?",
    arms: [
      { name: "Meaning", method: "vector", score: 0.84 },
      { name: "Keywords", method: "bm25", score: 0.9 },
      { name: "Connections", method: "graph", score: 0.89 },
    ],
    link: {
      from: "Mobile 3.2",
      relation: "blocked by",
      to: "SDK-482",
      fromNeighbors: ["Acme Logistics", "iOS 19"],
      toNeighbors: ["Mere", "Token cache"],
    },
    passage: {
      title: "SDK-482 · Push tokens rotate on cold start",
      kind: "Ticket",
      location: "comment 4 of 6",
      before: "Repro confirmed on iOS 19. ",
      cited: "3.2 can't ship until the token cache lands",
      after: "; Mere is pairing on it this week.",
    },
    answer:
      "SDK-482: push tokens rotate on cold start, and 3.2 waits on the token cache fix.",
  },
];

export type StationId =
  | "claude-code"
  | "codex"
  | "claude-desktop"
  | "antigravity"
  | "dashboard";

export type Station = {
  id: StationId;
  name: string;
  /** Position on the shared-memory figure's 400×250 canvas. */
  x: number;
  y: number;
};

/** The agents around the shared memory, as the figure lays them out. */
export const STATIONS: readonly Station[] = [
  { id: "claude-code", name: "Claude Code", x: 70, y: 46 },
  { id: "codex", name: "Codex", x: 330, y: 46 },
  { id: "claude-desktop", name: "Claude Desktop", x: 52, y: 172 },
  { id: "antigravity", name: "Antigravity", x: 348, y: 172 },
  { id: "dashboard", name: "Dashboard", x: 200, y: 230 },
];

export type Relay = {
  id: string;
  writer: StationId;
  note: string;
  reader: StationId;
  question: string;
  answer: string;
  source: string;
};

/**
 * One agent writes a note over MCP, another cites it later. The first relay
 * is the product demo's, run for real there; the rest follow the same sample
 * workspace.
 */
export const RELAYS: readonly Relay[] = [
  {
    id: "release",
    writer: "claude-code",
    note: "SDK-482 is fixed: the token cache merged. Mobile 3.2's release candidate goes out Thursday.",
    reader: "dashboard",
    question: "Is anyone we hurt on March 14 still waiting on us?",
    answer:
      "Acme Logistics, on Mobile 3.2. You can tell them the fix merged and the release candidate ships Thursday.",
    source: "Claude Code: SDK-482 fix merged",
  },
  {
    id: "billing",
    writer: "claude-desktop",
    note: "Billing moves to Stripe after the February 3 sync. Priya owns the migration; finance signed off on six weeks.",
    reader: "codex",
    question: "Which provider should the new invoice job call?",
    answer:
      "Stripe. Priya moved billing there on February 3, and the migration is hers.",
    source: "Claude Desktop: billing on Stripe",
  },
  {
    id: "timeout",
    writer: "codex",
    note: "Added a CI guard on the checkout timeout: a config push that sets it under 2s now fails.",
    reader: "claude-code",
    question: "Has anything changed around checkout timeouts since March 14?",
    answer:
      "Yes. Codex added a CI guard, so a push that sets the timeout under 2s fails.",
    source: "Codex: checkout timeout guard",
  },
];

export type StoreLayerId = "documents" | "vectors" | "graph";

export type StoreLayer = {
  id: StoreLayerId;
  name: string;
  holds: string;
  /** The extra service this layer saves you from running. */
  replaces: string;
};

/** What the one Postgres holds, top to bottom of the stack figure. */
export const STORE_LAYERS: readonly StoreLayer[] = [
  {
    id: "documents",
    name: "Documents",
    holds: "Every source, split into passages, with a keyword index.",
    replaces: "no search cluster",
  },
  {
    id: "vectors",
    name: "Vectors",
    holds: "One embedding per passage, behind an HNSW index (pgvector).",
    replaces: "no vector database",
  },
  {
    id: "graph",
    name: "Graph",
    holds: "Entities and relations, each tied to the passage it came from.",
    replaces: "no graph database",
  },
];

export type ToolGroup = {
  name: string;
  summary: string;
  tools: readonly string[];
  count: number;
};

type ToolGroupRule = {
  name: string;
  summary: string;
  matches: (tool: string) => boolean;
};

const startsWith =
  (...prefixes: readonly string[]) =>
  (tool: string): boolean =>
    prefixes.some((prefix) => tool.startsWith(prefix));

const TOOL_GROUP_RULES: readonly ToolGroupRule[] = [
  {
    name: "memory_*",
    summary: "Remember facts and recall them with sources",
    matches: startsWith("memory_"),
  },
  {
    name: "artifact_*",
    summary: "Ingest files, pages, and repos; search and edit them",
    matches: startsWith("artifact_"),
  },
  {
    name: "graph_*",
    summary: "People, projects, decisions, and the evidence for each link",
    matches: startsWith("graph_"),
  },
  {
    name: "workspace_*",
    summary: "Keep projects apart and catch drift",
    matches: startsWith("workspace_"),
  },
  {
    name: "web_* · browser_run",
    summary: "Search and read the web, sandboxed",
    matches: startsWith("web_", "browser_"),
  },
  {
    name: "eval_*",
    summary: "Track retrieval quality across runs",
    matches: startsWith("eval_"),
  },
  {
    name: "extract",
    summary: "Preview what the graph would learn from a text",
    matches: (tool) => tool === "extract",
  },
  {
    name: "health_check",
    summary: "Check that the database and models are reachable",
    matches: (tool) => tool === "health_check",
  },
];

const ALL_TOOLS: readonly string[] = [...TOOL_NAMES, ...MCP_ONLY];

/** Read off the tool registry, so the page cannot drift from the server. */
export const TOOL_GROUPS: readonly ToolGroup[] = TOOL_GROUP_RULES.map(
  ({ name, summary, matches }) => {
    const tools = ALL_TOOLS.filter(matches);
    return { name, summary, tools, count: tools.length };
  },
);

export const TOOL_COUNT = ALL_TOOLS.length;

export type StackFact = {
  label: string;
  body: string;
};

export type WizardEntry =
  | { kind: "ask"; prompt: string; answer: string }
  | { kind: "task"; text: string }
  | { kind: "log"; text: string };

/** One fully local `just init` run, in the wizard's own wording. */
export const WIZARD_RUN: readonly WizardEntry[] = [
  {
    kind: "ask",
    prompt: "Choose your inference setup",
    answer: "Ollama (fully local)",
  },
  { kind: "ask", prompt: "Ollama host URL", answer: "http://localhost:11434" },
  { kind: "task", text: "Found 6 Ollama models" },
  {
    kind: "ask",
    prompt: "Ollama embedding model (1024-dim)",
    answer: "bge-m3:latest",
  },
  { kind: "ask", prompt: "Ollama completion model", answer: "gemma4:12b" },
  {
    kind: "ask",
    prompt: "Local HTTPS for PWA installability?",
    answer: "Yes — Caddy with trusted local HTTPS",
  },
  { kind: "ask", prompt: "Local hostname", answer: "renkonos.localhost" },
  {
    kind: "ask",
    prompt: "Also expose MCP server at https://mcp.renkonos.localhost?",
    answer: "Yes",
  },
  {
    kind: "ask",
    prompt: "Start local Postgres (Docker) and run migrations now?",
    answer: "Yes",
  },
  {
    kind: "ask",
    prompt: "How do you want to run RenkonOS?",
    answer: "Always-on background services (macOS LaunchAgents)",
  },
  {
    kind: "ask",
    prompt: "Install chrome-headless-shell for the browser_run tool now?",
    answer: "Yes",
  },
  {
    kind: "task",
    text: "chrome-headless-shell installed: ~/.renkonos/browsers/chrome-headless-shell",
  },
  { kind: "task", text: "Postgres running & migrated" },
  { kind: "log", text: "Background services installed and running" },
];

export const WIZARD_SUMMARY: readonly string[] = [
  "Dashboard: https://renkonos.localhost",
  "MCP:       https://mcp.renkonos.localhost/mcp",
  "CLI:       renkonos (try: renkonos doctor)",
];

export type DoctorCheck = {
  status: "pass" | "fail";
  name: string;
  message: string;
  hint?: string;
  fix?: string;
};

/** `bun run doctor` on a fresh clone, in its own wording: two checks to fix. */
export const DOCTOR_RUN: readonly DoctorCheck[] = [
  { status: "pass", name: "Bun Runtime", message: "v1.4.5" },
  { status: "pass", name: "Docker Engine", message: "29.5.2 (colima)" },
  { status: "pass", name: "Docker Compose", message: "v5.5.1" },
  { status: "pass", name: "ffmpeg", message: "8.1.1" },
  { status: "pass", name: "Environment Config", message: ".env" },
  {
    status: "pass",
    name: "Shell Env Overrides",
    message: "none (shell agrees with .env)",
  },
  {
    status: "pass",
    name: "Dependencies",
    message: "node_modules matches every package.json",
  },
  {
    status: "fail",
    name: "Postgres Connection",
    message: "Nothing is listening at localhost:5433/postgres",
    hint: "The dev Postgres container is not running.",
    fix: "just dev-up",
  },
  { status: "pass", name: "Ollama API", message: "localhost:11434" },
  {
    status: "fail",
    name: "Required AI Models",
    message: "Missing models: bge-m3:latest",
    fix: "ollama pull bge-m3:latest",
  },
  { status: "pass", name: "MCP API Key", message: "set" },
  {
    status: "pass",
    name: "Browser (belt)",
    message: "belt-webdriver 0.19.0, default browser launches",
  },
];

export const DOCTOR_SKIPPED: readonly string[] = [
  "Background Services",
  "Caddy HTTPS",
  "Fallback Metrics",
  ".env.prod Permissions",
  "Browser Sidecar Auth",
  "Bun Reachable By Service Units",
];

export const STACK_FACTS: readonly StackFact[] = [
  {
    label: "Storage",
    body: "Postgres with pgvector holds the documents, the vectors, and the graph.",
  },
  {
    label: "Models",
    body: "Local models through Ollama, or OpenRouter when you want bigger ones.",
  },
  {
    label: "Privacy",
    body: "Self-hosted: on your laptop, a home server, or a VPS. With local models, nothing leaves your infrastructure.",
  },
];

export type FaqItem = {
  question: string;
  answer: string;
};

/** Only what the product and its docs already state. */
export const FAQ: readonly FaqItem[] = [
  {
    question: "Is there a hosted version?",
    answer:
      "No. RenkonOS runs on your own machine: a laptop, a home server, or a VPS. There is no RenkonOS cloud account to sign up for.",
  },
  {
    question: "How do I get it?",
    answer:
      "RenkonOS is open source under the Apache License 2.0. Clone github.com/renkonos/app and start it with Docker Compose, or paste the setup prompt on the install page into your coding agent.",
  },
  {
    question: "Where does my data go?",
    answer:
      "Into one Postgres that you run. With local models through Ollama, nothing leaves your infrastructure. If you route to OpenRouter for bigger models, the text sent for embeddings and answers goes to that provider.",
  },
  {
    question: "What do local models need?",
    answer:
      "The fully local setup runs an embedding model (bge-m3) and a completion model from the gemma4 family (such as gemma4:12b) in Ollama. On lighter hardware, send completions to OpenRouter instead.",
  },
  {
    question: "Can my agent write to it, or only read?",
    answer:
      "Both. Agents save notes over MCP, and other agents cite them like any document. Read-only and write tools are explicitly annotated in MCP, so your client can prompt for approval before mutating memory.",
  },
];
