import { type ChartSpec, chartSpec } from "./chart-spec";
import { CodeBlock, CodeBlockCode } from "./code-block";
import { DataChart } from "./on-demand";

/** Parses a ```chart fence body, or null when it isn't (yet) a valid spec. */
export function parseChartFence(source: string): ChartSpec | null {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    return null;
  }
  const parsed = chartSpec.safeParse(json);
  return parsed.success ? parsed.data : null;
}

type ChartFenceProps = {
  source: string;
};

/**
 * Renders a ```chart code fence the assistant wrote. Unlike the mermaid
 * fence this needs no streaming grace period: an incomplete spec is
 * indistinguishable from an invalid one and both render as the JSON source,
 * which is the fallback we want anyway — the block simply becomes a chart
 * on the update that closes the object.
 */
export function ChartFence({ source }: ChartFenceProps) {
  const spec = parseChartFence(source);

  return spec ? (
    <DataChart spec={spec} />
  ) : (
    <CodeBlock>
      <CodeBlockCode code={source} language="json" />
    </CodeBlock>
  );
}
