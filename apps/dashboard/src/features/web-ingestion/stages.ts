export type Stage = {
  id: string;
  label: string;
  detail: string;
  startsAtMs: number;
};

export const BASE_STAGES: readonly Stage[] = [
  {
    id: "fetch",
    label: "Fetching URL",
    detail: "Downloading the page",
    startsAtMs: 0,
  },
  {
    id: "distill",
    label: "Distilling content",
    detail: "Extracting readable text (HTML, PDF, markdown, or plain text)",
    startsAtMs: 1500,
  },
  {
    id: "chunk",
    label: "Chunking",
    detail: "Splitting into retrieval units",
    startsAtMs: 4500,
  },
  {
    id: "embed",
    label: "Generating embeddings",
    detail: "Vectorising each chunk with your configured embedding provider",
    startsAtMs: 6500,
  },
];

export const GRAPH_STAGE: Stage = {
  id: "graph",
  label: "Extracting entities & relations",
  detail: "Building the knowledge graph (slowest step)",
  startsAtMs: 12000,
};

export const ingestionStages = (extractGraph: boolean): readonly Stage[] =>
  extractGraph ? [...BASE_STAGES, GRAPH_STAGE] : BASE_STAGES;

export function activeStageIndex(
  elapsedMs: number,
  stages: readonly Stage[],
): number {
  let idx = 0;
  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    if (s && elapsedMs >= s.startsAtMs) idx = i;
  }
  return idx;
}
