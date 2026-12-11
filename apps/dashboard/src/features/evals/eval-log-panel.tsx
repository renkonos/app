import { CodeBlock, CodeBlockCode, TextShimmerLoader } from "@renkonos/ui";

type EvalLogPanelProps = {
  lines: string[];
  emptyHint?: string;
  /** Shimmer the empty hint while a run is still producing logs. */
  shimmerEmpty?: boolean;
};

/** Live stdout/stderr ring — CodeBlock so logs match artifact/console chrome. */
export const EvalLogPanel = ({
  lines,
  emptyHint = "No log output yet.",
  shimmerEmpty = false,
}: EvalLogPanelProps) =>
  lines.length === 0 ? (
    shimmerEmpty ? (
      <TextShimmerLoader
        text={emptyHint}
        size="sm"
        className="font-mono text-xs"
      />
    ) : (
      <p className="font-mono text-xs text-muted-foreground">{emptyHint}</p>
    )
  ) : (
    <CodeBlock className="max-h-128 overflow-y-auto">
      <CodeBlockCode code={lines.join("\n")} language="bash" />
    </CodeBlock>
  );
