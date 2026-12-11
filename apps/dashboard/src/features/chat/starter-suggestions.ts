import {
  Compass,
  GitCompare,
  Globe,
  type LucideIcon,
  Network,
  ScanText,
  Sparkles,
} from "lucide-react";
import type { StarterContext } from "./load-chat-data";

export type SuggestionKind =
  | "explore"
  | "summarize"
  | "graph"
  | "ingest"
  | "compare"
  | "capabilities";

export type Suggestion = {
  kind: SuggestionKind;
  title: string;
  prompt: string;
};

export const KIND_META: Record<
  SuggestionKind,
  { icon: LucideIcon; label: string }
> = {
  explore: { icon: Compass, label: "Explore" },
  summarize: { icon: ScanText, label: "Summarize" },
  graph: { icon: Network, label: "Graph" },
  ingest: { icon: Globe, label: "Ingest" },
  compare: { icon: GitCompare, label: "Compare" },
  capabilities: { icon: Sparkles, label: "Discover" },
};

const TITLE_DISPLAY_CAP = 60;

const truncateTitle = (title: string): string =>
  title.length <= TITLE_DISPLAY_CAP
    ? title
    : `${title.slice(0, TITLE_DISPLAY_CAP - 1).trimEnd()}…`;

const EMPTY_WORKSPACE_SUGGESTIONS: Suggestion[] = [
  {
    kind: "ingest",
    title: "Ingest a webpage",
    prompt: "Ingest a webpage and summarize it.",
  },
  {
    kind: "capabilities",
    title: "Connect tools",
    prompt: "How do I connect MCP server tools?",
  },
  {
    kind: "capabilities",
    title: "Add documents",
    prompt: "How do I add documents to this workspace?",
  },
  {
    kind: "capabilities",
    title: "What can you do?",
    prompt: "What can you do?",
  },
];

const graphSuggestion = (ctx: StarterContext): Suggestion => {
  if (ctx.topEntity) {
    return {
      kind: "graph",
      title: `Trace ${ctx.topEntity.name}`,
      prompt: `Show entities related to "${ctx.topEntity.name}".`,
    };
  }
  if (ctx.entityTypes.length > 0) {
    return {
      kind: "graph",
      title: `Browse ${ctx.entityTypes[0]}`,
      prompt: `List entities of type "${ctx.entityTypes[0]}".`,
    };
  }
  return {
    kind: "graph",
    title: "Entity types",
    prompt: "List all entity types in this workspace.",
  };
};

/**
 * Starter prompts derived from what the workspace actually holds. Shared by
 * the new-conversation callout (cards) and the composer's `/` menu — the
 * callout only exists before the first turn, so `/` is how these stay
 * reachable for the rest of the conversation.
 */
export function buildSuggestions(ctx: StarterContext): Suggestion[] {
  if (ctx.artifactCount === 0) return EMPTY_WORKSPACE_SUGGESTIONS;

  return [
    {
      kind: "explore",
      title: "Browse workspace",
      prompt: "What's in this workspace?",
    },
    {
      kind: "summarize",
      title: "Summarize latest",
      prompt: ctx.recentArtifact
        ? `Summarize "${truncateTitle(ctx.recentArtifact.title)}".`
        : "Summarize the most recent artifact.",
    },
    graphSuggestion(ctx),
    ctx.entityTypes.length > 1
      ? {
          kind: "compare",
          title: "Compare types",
          prompt: `Compare "${ctx.entityTypes[0]}" and "${ctx.entityTypes[1]}" entities.`,
        }
      : {
          kind: "ingest",
          title: "Ingest a webpage",
          prompt: "Ingest a webpage and summarize it.",
        },
  ];
}
