import { okAsync, type ResultAsync } from "@onrails/result";
import { z } from "zod";
import { TOOL_NAMES } from "./tool-name";
import type { AgentToolServices, ToolCtx } from "./types";
import { defineTool } from "./types";

export const memoryDescribeDescription =
  "Describe this memory engine: its capability claims and the canonical " +
  "tool surface grouped by namespace. Lets an external agent introspect " +
  "renkonos and self-configure against it. Read-only.";

export const memoryDescribeInput = z.object({});

export type MemoryDescribeInput = z.infer<typeof memoryDescribeInput>;

export const memoryDescribeOutput = z.object({
  engine: z.literal("renkonos"),
  capabilities: z.object({
    hybridRetrieval: z.string(),
    temporalAsOf: z.string(),
    workspaceScoping: z.string(),
    evidenceGrounding: z.string(),
  }),
  /** Canonical tool names grouped by namespace prefix. */
  tools: z.object({
    memory: z.array(z.string()),
    artifact: z.array(z.string()),
    graph: z.array(z.string()),
    workspace: z.array(z.string()),
    other: z.array(z.string()),
  }),
});

export type MemoryDescribeOutput = z.infer<typeof memoryDescribeOutput>;

const CAPABILITIES = {
  hybridRetrieval:
    "Hybrid retrieval over vector + lexical + graph branches, fused with RRF.",
  temporalAsOf:
    "Temporal as-of queries: recall the graph as it was valid at a given time.",
  workspaceScoping: "Every operation is scoped to a workspaceId.",
  evidenceGrounding: "Graph facts are grounded in their source chunks.",
} as const;

/** Group the canonical tool names by their `namespace_` prefix. */
const groupTools = (): MemoryDescribeOutput["tools"] => {
  const tools: MemoryDescribeOutput["tools"] = {
    memory: [],
    artifact: [],
    graph: [],
    workspace: [],
    other: [],
  };
  for (const name of TOOL_NAMES) {
    const prefix = name.split("_")[0];
    if (prefix === "memory") tools.memory.push(name);
    else if (prefix === "artifact") tools.artifact.push(name);
    else if (prefix === "graph") tools.graph.push(name);
    else if (prefix === "workspace") tools.workspace.push(name);
    else tools.other.push(name);
  }
  return tools;
};

export const executeMemoryDescribe = (
  _args: MemoryDescribeInput,
  _services: AgentToolServices,
  _ctx: ToolCtx,
): ResultAsync<MemoryDescribeOutput, Error> =>
  okAsync({
    engine: "renkonos" as const,
    capabilities: CAPABILITIES,
    tools: groupTools(),
  });

export const memoryDescribe = defineTool({
  name: "memory_describe",
  description: memoryDescribeDescription,
  input: memoryDescribeInput,
  output: memoryDescribeOutput,
  writes: false,
  mutating: false,
  execute: executeMemoryDescribe,
});
