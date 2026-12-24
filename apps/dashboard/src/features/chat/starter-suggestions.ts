import type { StarterContext } from "./load-chat-data";

export type Suggestion = {
  title: string;
  prompt: string;
};

const TITLE_DISPLAY_CAP = 60;

const truncateTitle = (title: string): string =>
  title.length <= TITLE_DISPLAY_CAP
    ? title
    : `${title.slice(0, TITLE_DISPLAY_CAP - 1).trimEnd()}…`;

const EMPTY_WORKSPACE_SUGGESTIONS: Suggestion[] = [
  {
    title: "Ingest a webpage",
    prompt: "Ingest a webpage and summarize it.",
  },
  {
    title: "Connect tools",
    prompt: "How do I connect MCP server tools?",
  },
  {
    title: "Add documents",
    prompt: "How do I add documents to this workspace?",
  },
  {
    title: "What can you do?",
    prompt: "What can you do?",
  },
];

const graphSuggestion = (ctx: StarterContext): Suggestion => {
  if (ctx.topEntity) {
    return {
      title: `Trace ${ctx.topEntity.name}`,
      prompt: `Show entities related to "${ctx.topEntity.name}".`,
    };
  }
  if (ctx.entityTypes.length > 0) {
    return {
      title: `Browse ${ctx.entityTypes[0]}`,
      prompt: `List entities of type "${ctx.entityTypes[0]}".`,
    };
  }
  return {
    title: "Entity types",
    prompt: "List all entity types in this workspace.",
  };
};

/**
 * Starter prompts derived from what the workspace actually holds. Shared by
 * the start screen and the composer's `/` menu — the
 * start screen only exists before the first turn, so `/` is how these stay
 * reachable for the rest of the conversation.
 */
export function buildSuggestions(ctx: StarterContext): Suggestion[] {
  if (ctx.artifactCount === 0) return EMPTY_WORKSPACE_SUGGESTIONS;

  return [
    {
      title: "Browse workspace",
      prompt: "What's in this workspace?",
    },
    {
      title: "Summarize latest",
      prompt: ctx.recentArtifact
        ? `Summarize "${truncateTitle(ctx.recentArtifact.title)}".`
        : "Summarize the most recent artifact.",
    },
    graphSuggestion(ctx),
    ctx.entityTypes.length > 1
      ? {
          title: "Compare types",
          prompt: `Compare "${ctx.entityTypes[0]}" and "${ctx.entityTypes[1]}" entities.`,
        }
      : {
          title: "Ingest a webpage",
          prompt: "Ingest a webpage and summarize it.",
        },
  ];
}
