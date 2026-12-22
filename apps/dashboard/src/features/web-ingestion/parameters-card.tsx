import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  MetaLabel,
} from "@renkonos/ui";
import tw from "@styled-cva/react";
import { useQuery } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { getSettings } from "~/server/services";
import {
  embeddingModelLabel,
  resolveEmbeddingProvider,
} from "./embedding-provider-display";
import type { IngestionMode } from "./search-params";

const ParameterValue = tw.dd("min-w-0 truncate text-xs text-foreground", {
  variants: { $mono: "font-mono" },
});

type ParametersCardProps = { mode: IngestionMode };

export function ParametersCard({ mode }: ParametersCardProps) {
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: () => getSettings(),
    staleTime: 60_000,
  });

  const embeddingProvider = resolveEmbeddingProvider(settings.data?.inference);
  const embeddingModel = embeddingModelLabel(settings.data?.inference);

  return (
    <Card className="border-border/50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <SlidersHorizontal className="size-3.5 text-primary" aria-hidden />
          Pipeline Parameters
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="space-y-2.5">
          <ParamRow label="Chunking" value="1000 chars / 200 overlap" />
          <ParamRow
            label="Embedding"
            value={settings.isLoading ? "Loading…" : embeddingModel}
            mono
          />
          <ParamRow
            label="Inference"
            value={settings.isLoading ? "Loading…" : embeddingProvider}
          />
        </dl>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Documents are split, embedded, and indexed. Enabling graph extraction
          adds an LLM-driven entity / relation pass that dominates total
          duration.
        </p>
        <p className="text-xs text-muted-foreground/80 italic leading-relaxed">
          {mode === "batch"
            ? "Every URL in a batch uses these pipeline defaults — per-URL overrides aren't available in batch mode."
            : "Override chunking and embedding per ingest under Advanced."}
        </p>
      </CardContent>
    </Card>
  );
}

type ParamRowProps = {
  label: string;
  value: string;
  mono?: boolean;
};

function ParamRow({ label, value, mono }: ParamRowProps) {
  return (
    <div className="flex items-center justify-between gap-3">
      <MetaLabel as="dt">{label}</MetaLabel>
      <ParameterValue $mono={mono} title={value}>
        {value}
      </ParameterValue>
    </div>
  );
}
