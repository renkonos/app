import type {
  ArtifactAggregateOutput,
  ArtifactSearchHit,
  GraphSearchOutput,
  MemoryQueryInput,
} from "@renkonos/agent-tools";
import {
  Badge,
  barSpec,
  CodeBlock,
  CodeBlockCode,
  DataChart,
  DocumentIcon,
  EntitiesIcon,
  MetaLabel,
  RelationIcon,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { z } from "zod";
import type { ChatToolName } from "~/server/agent/tool-name";
import { parseChartable } from "./tool-result-chart";

type ToolOutputRenderer = (
  output: unknown,
  workspaceId: string,
) => ReactNode | null;

type ToolInputRenderer = (input: unknown) => ReactNode | null;

/**
 * Per-tool views of a tool's `input`, in place of its JSON. Same
 * duplicated-schema rationale as `TOOL_OUTPUT_RENDERERS` below.
 */
const TOOL_INPUT_RENDERERS: Partial<Record<ChatToolName, ToolInputRenderer>> = {
  memory_query: renderMemoryQueryInput,
};

export const renderToolInput = (name: string, input: unknown): ReactNode =>
  TOOL_INPUT_RENDERERS[name as ChatToolName]?.(input) ?? null;

// `timeoutMs` is optional here (unlike `MemoryQueryInput`, where the schema's
// `.default()` fills it in) because this validates the raw wire args the
// model sent, which omit it when the caller relied on the default.
const localMemoryQueryInput = z.object({
  code: z.string(),
  timeoutMs: z.number().optional(),
}) satisfies z.ZodType<
  Pick<MemoryQueryInput, "code"> & Partial<Pick<MemoryQueryInput, "timeoutMs">>
>;

function renderMemoryQueryInput(input: unknown): ReactNode | null {
  const parsed = localMemoryQueryInput.safeParse(input);
  if (!parsed.success) return null;
  const { data } = parsed;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <MetaLabel className="normal-case">memory_query</MetaLabel>
        {data.timeoutMs !== undefined && (
          <Badge variant="outline" className="font-mono text-[11px]">
            timeout {data.timeoutMs}ms
          </Badge>
        )}
      </div>
      <CodeBlock className="max-h-80 overflow-y-auto">
        <CodeBlockCode code={data.code} language="javascript" />
      </CodeBlock>
    </div>
  );
}

/**
 * Per-tool views of a call's output, in place of its JSON. Each one checks
 * `output` against a local copy of the tool's Zod schema rather than trusting
 * the wire shape, so drift degrades to the JSON instead of throwing.
 *
 * The schemas are duplicated (not imported) from `@renkonos/agent-tools`
 * on purpose: that package's barrel pulls in `@renkonos/storage` and other
 * server-only packages that don't bundle for the browser (Vite marks Bun's
 * builtin module external, which the client can't resolve at runtime — see
 * `vite.config.ts`'s `ssr.external` comment). Only the *types* are imported
 * (erased at compile time); `satisfies` below pins each local schema to the
 * real output type so a server-side shape change is a compile error here.
 */
const TOOL_OUTPUT_RENDERERS: Partial<Record<ChatToolName, ToolOutputRenderer>> =
  {
    graph_search: renderGraphSearch,
    artifact_search: renderArtifactSearch,
  };

export const renderToolOutput = (
  name: string,
  output: unknown,
  workspaceId: string,
): ReactNode =>
  TOOL_OUTPUT_RENDERERS[name as ChatToolName]?.(output, workspaceId) ?? null;

/** Charts. The thread keeps them in view after the work folds away. */
const TOOL_FIGURE_RENDERERS: Partial<
  Record<ChatToolName, (output: unknown) => ReactNode | null>
> = {
  artifact_aggregate: renderArtifactAggregate,
  memory_query: renderMemoryQueryOutput,
};

export const renderToolFigure = (name: string, output: unknown): ReactNode =>
  TOOL_FIGURE_RENDERERS[name as ChatToolName]?.(output) ?? null;

const localArtifactAggregateOutput = z.object({
  groups: z.array(z.object({ key: z.string(), count: z.number() })),
  total: z.number(),
  truncated: z.boolean(),
}) satisfies z.ZodType<ArtifactAggregateOutput>;

/** Unlike memory_query's shape sniff, this output is a series by construction. */
function renderArtifactAggregate(output: unknown): ReactNode | null {
  const parsed = localArtifactAggregateOutput.safeParse(output);
  if (!parsed.success) return null;
  const spec = barSpec(
    parsed.data.groups.map((g) => ({ label: g.key, value: g.count })),
  );
  return spec ? <DataChart spec={spec} /> : null;
}

/**
 * `memory_query` returns whatever the sandboxed program computed, so unlike
 * the two renderers below there is no schema to validate against — the script
 * either returned a `chartSpec` on purpose or wrote something a shape sniff
 * recognises. Anything else keeps the JSON payload, which for this tool is
 * often the point.
 */
function renderMemoryQueryOutput(output: unknown): ReactNode | null {
  const spec = parseChartable(output);
  return spec ? <DataChart spec={spec} /> : null;
}

const localGraphSearchOutput = z.object({
  found: z.boolean(),
  entity: z
    .object({
      id: z.string(),
      name: z.string(),
      type: z.string(),
      metadata: z.record(z.string(), z.unknown()).nullable(),
    })
    .nullable(),
}) satisfies z.ZodType<GraphSearchOutput>;

/** Without the dates: the card does not show them, and saved chats lack them. */
type RenderedSearchOutput = {
  results: Omit<ArtifactSearchHit, "createdAt" | "occurredAt">[];
};

const localArtifactSearchOutput = z.object({
  results: z.array(
    z.object({
      artifactId: z.string(),
      artifactTitle: z.string(),
      artifactType: z.string(),
      chunkId: z.string(),
      chunkIndex: z.number(),
      content: z.string(),
      // Nullable, matching artifactSearchOutput: a lexical/graph-only hit has
      // no vector distance. A bare `z.number()` here fails safeParse for the
      // whole result and silently renders no card at all.
      distance: z.number().nullable(),
      sourceTrust: z.enum(["user", "web", "upload", "agent"]),
      lexicalScore: z.number().optional(),
      graphScore: z.number().optional(),
    }),
  ),
  graphContext: z
    .object({
      entities: z.array(
        z.object({ id: z.string(), name: z.string(), type: z.string() }),
      ),
    })
    .optional(),
}) satisfies z.ZodType<RenderedSearchOutput>;

function renderGraphSearch(output: unknown): ReactNode | null {
  const parsed = localGraphSearchOutput.safeParse(output);
  if (!parsed.success) return null;
  const { data } = parsed;

  if (!data.found || !data.entity) {
    return (
      <p className="text-xs text-muted-foreground">
        No matching entity in the graph.
      </p>
    );
  }

  const metadataEntries = Object.entries(data.entity.metadata ?? {}).slice(
    0,
    6,
  );

  return (
    <div className="flex items-start gap-2 rounded-md bg-muted/40 p-2">
      <EntitiesIcon className="mt-0.5 size-3.5 shrink-0 text-primary/70" />
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs font-medium">
            {data.entity.name}
          </span>
          <Badge variant="outline" className="font-mono text-[11px]">
            {data.entity.type}
          </Badge>
        </div>
        {metadataEntries.length > 0 && (
          <dl className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            {metadataEntries.map(([key, value]) => (
              <div key={key} className="flex gap-1">
                <dt className="font-mono">{key}:</dt>
                <dd className="truncate">{String(value)}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}

function renderArtifactSearch(
  output: unknown,
  workspaceId: string,
): ReactNode | null {
  const parsed = localArtifactSearchOutput.safeParse(output);
  if (!parsed.success) return null;
  const { data } = parsed;

  if (data.results.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No matching artifacts found.
      </p>
    );
  }

  const relatedEntities = data.graphContext?.entities.slice(0, 8) ?? [];

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-px">
        {data.results.map((hit) => (
          <li key={hit.chunkId}>
            <Link
              to="/w/$workspaceId/artifacts/$artifactId"
              params={{ workspaceId, artifactId: hit.artifactId }}
              search={{ q: "", repo: "", view: "list", page: 1, limit: 25 }}
              className="block rounded-md p-2 transition-colors hover:bg-muted/60"
            >
              <div className="flex items-center gap-1.5">
                <DocumentIcon className="size-3.5 shrink-0 text-primary/60" />
                <span className="truncate text-xs font-medium">
                  {hit.artifactTitle}
                </span>
                <Badge variant="outline" className="shrink-0 text-[11px]">
                  {hit.artifactType}
                </Badge>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                {hit.content}
              </p>
            </Link>
          </li>
        ))}
      </ul>
      {relatedEntities.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <RelationIcon className="size-3 shrink-0 text-primary/60" />
          <span>Related:</span>
          {relatedEntities.map((entity) => (
            <Badge
              key={entity.id}
              variant="outline"
              className="font-mono text-[11px]"
            >
              {entity.name}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
