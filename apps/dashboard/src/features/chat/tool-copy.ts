import { DocumentIcon, EvalsIcon, GraphIcon } from "@renkonos/ui";
import type { ToolCallPart } from "@tanstack/ai";
import {
  Boxes,
  ChartColumn,
  FilePen,
  FilePlus,
  Globe,
  type LucideIcon,
  Search,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import type { ChatToolName } from "~/server/agent/tool-name";

/** How the thread names a tool, in the words of the person who reads it. */
export type ToolCopy = {
  readonly icon: LucideIcon;
  /** The action as an approval asks for it: "Update source details". */
  readonly ask: string;
  readonly running: string;
  readonly done: string;
  /** Input field that says what the call was about. */
  readonly subject?: string;
};

const CHAT_TOOL_COPY: Record<ChatToolName, ToolCopy> = {
  memory_remember: {
    icon: FilePlus,
    ask: "Save a memory",
    running: "Saving a memory",
    done: "Saved a memory",
    subject: "title",
  },
  memory_describe: {
    icon: Boxes,
    ask: "Check capabilities",
    running: "Checking capabilities",
    done: "Checked capabilities",
  },
  memory_search: {
    icon: Search,
    ask: "Search memory",
    running: "Searching memory",
    done: "Searched memory",
    subject: "query",
  },
  memory_query: {
    icon: SquareTerminal,
    ask: "Run a query",
    running: "Running a query",
    done: "Ran a query",
  },
  artifact_search: {
    icon: Search,
    ask: "Search sources",
    running: "Searching sources",
    done: "Searched sources",
    subject: "query",
  },
  artifact_get: {
    icon: DocumentIcon,
    ask: "Read a source",
    running: "Reading a source",
    done: "Read a source",
  },
  artifact_aggregate: {
    icon: ChartColumn,
    ask: "Count sources",
    running: "Counting sources",
    done: "Counted sources",
  },
  artifact_ingest: {
    icon: FilePlus,
    ask: "Add a source",
    running: "Adding a source",
    done: "Added a source",
    subject: "title",
  },
  artifact_ingest_web: {
    icon: FilePlus,
    ask: "Add a web page",
    running: "Adding a web page",
    done: "Added a web page",
    subject: "url",
  },
  artifact_ingest_repo: {
    icon: FilePlus,
    ask: "Add a repository",
    running: "Adding a repository",
    done: "Added a repository",
    subject: "repoUrl",
  },
  artifact_ingest_git_repo: {
    icon: FilePlus,
    ask: "Add a repository",
    running: "Adding a repository",
    done: "Added a repository",
    subject: "repoUrl",
  },
  artifact_extract_graph: {
    icon: GraphIcon,
    ask: "Extract entities from a source",
    running: "Extracting entities",
    done: "Extracted entities",
  },
  artifact_update: {
    icon: FilePen,
    ask: "Replace the content of a source",
    running: "Updating a source",
    done: "Updated a source",
    subject: "title",
  },
  artifact_patch: {
    icon: FilePen,
    ask: "Update the details of a source",
    running: "Updating source details",
    done: "Updated source details",
  },
  artifact_upsert: {
    icon: FilePen,
    ask: "Save a source",
    running: "Saving a source",
    done: "Saved a source",
    subject: "title",
  },
  graph_search: {
    icon: GraphIcon,
    ask: "Look up an entity",
    running: "Looking up an entity",
    done: "Looked up an entity",
    subject: "query",
  },
  graph_get_neighborhood: {
    icon: GraphIcon,
    ask: "Follow relations",
    running: "Following relations",
    done: "Followed relations",
  },
  graph_get_evidence: {
    icon: GraphIcon,
    ask: "Check evidence",
    running: "Checking evidence",
    done: "Checked evidence",
  },
  graph_feedback: {
    icon: GraphIcon,
    ask: "Rate a relation",
    running: "Rating a relation",
    done: "Rated a relation",
  },
  workspace_drift: {
    icon: Boxes,
    ask: "Check for changes",
    running: "Checking for changes",
    done: "Checked for changes",
  },
  web_search: {
    icon: Globe,
    ask: "Search the web",
    running: "Searching the web",
    done: "Searched the web",
    subject: "query",
  },
  web_fetch: {
    icon: Globe,
    ask: "Read a web page",
    running: "Reading a web page",
    done: "Read a web page",
    subject: "url",
  },
  browser_run: {
    icon: Globe,
    ask: "Use the browser",
    running: "Using the browser",
    done: "Used the browser",
  },
  eval_list_runs: {
    icon: EvalsIcon,
    ask: "List eval runs",
    running: "Listing eval runs",
    done: "Listed eval runs",
  },
  eval_get_run: {
    icon: EvalsIcon,
    ask: "Open an eval run",
    running: "Opening an eval run",
    done: "Opened an eval run",
  },
  eval_compare_runs: {
    icon: EvalsIcon,
    ask: "Compare eval runs",
    running: "Comparing eval runs",
    done: "Compared eval runs",
  },
};

const isChatTool = (name: string): name is ChatToolName =>
  Object.hasOwn(CHAT_TOOL_COPY, name);

/** Tools of connected MCP servers have no copy: their own name, spaced. */
export const toolCopy = (name: string): ToolCopy => {
  if (isChatTool(name)) return CHAT_TOOL_COPY[name];
  const spaced = name.replace(/_+/g, " ").trim();
  return {
    icon: Wrench,
    ask: `Run ${spaced}`,
    running: `Running ${spaced}`,
    done: `Ran ${spaced}`,
  };
};

const fieldOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;

const textField = (value: unknown, key: string): string | undefined => {
  const field = fieldOf(value, key);
  return typeof field === "string" && field.trim() ? field.trim() : undefined;
};

/** What the call was about, or nothing when its arguments do not say. */
export const toolSubject = ({
  name,
  input,
}: Pick<ToolCallPart, "name" | "input">): string | undefined => {
  const key = toolCopy(name).subject;
  return key
    ? textField(input, key)?.replace(/^https?:\/\/(www\.)?|\/$/g, "")
    : undefined;
};

/** The source that a call reads or changes, for a title in place of an id. */
export const toolArtifactId = (input: unknown): string | undefined =>
  textField(input, "artifactId");

/** One short fact about the result: "3 results", "No match". */
export const toolOutcome = (output: unknown): string | undefined => {
  const results = fieldOf(output, "results");
  if (Array.isArray(results)) {
    return `${results.length} ${results.length === 1 ? "result" : "results"}`;
  }
  return fieldOf(output, "found") === false ? "No match" : undefined;
};

/** "Searched sources, looked up an entity": each kind of step, once. */
export const activitySummary = (names: readonly string[]): string =>
  [...new Set(names.map((name) => toolCopy(name).done))]
    .map((done, i) => (i === 0 ? done : done[0]?.toLowerCase() + done.slice(1)))
    .join(", ");
