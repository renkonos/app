import { lazy, Suspense } from "react";
import { CodeBlock, CodeBlockCode } from "./code-block";
import type { DataChartProps } from "./data-chart";
import type { MermaidDiagramProps } from "./mermaid-diagram";

// Recharts and Mermaid are most of a megabyte, so each loads when something
// first draws it. The source stands in while the chunk loads, and stays if it
// cannot load: a failed chunk must not take the whole conversation down.

const ChartSource = ({ spec }: DataChartProps) => (
  <CodeBlock>
    <CodeBlockCode code={JSON.stringify(spec, null, 2)} language="json" />
  </CodeBlock>
);

const MermaidSource = ({ code }: MermaidDiagramProps) => (
  <CodeBlock>
    <CodeBlockCode code={code} language="mermaid" />
  </CodeBlock>
);

const LazyDataChart = lazy(() =>
  import("./data-chart").then(
    (module) => ({ default: module.DataChart }),
    () => ({ default: ChartSource }),
  ),
);

const LazyMermaidDiagram = lazy(() =>
  import("./mermaid-diagram").then(
    (module) => ({ default: module.MermaidDiagram }),
    () => ({ default: MermaidSource }),
  ),
);

export const DataChart = (props: DataChartProps) => (
  <Suspense fallback={<ChartSource {...props} />}>
    <LazyDataChart {...props} />
  </Suspense>
);

export const MermaidDiagram = (props: MermaidDiagramProps) => (
  <Suspense fallback={<MermaidSource {...props} />}>
    <LazyMermaidDiagram {...props} />
  </Suspense>
);
