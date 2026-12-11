import type { ResultAsync } from "@onrails/result";
import { ExtractionResultSchema } from "@renkonos/graph";
import { z } from "zod";
import { type AgentToolServices, defineTool, type ToolCtx } from "./types";

export const extractDescription =
  "Preview the entities and relations that would be extracted from a block " +
  "of text, WITHOUT persisting anything to the graph. Use it to inspect what " +
  "an ingest would produce before committing.";

export const extractInput = z.object({
  text: z.string().min(1).max(50_000).describe("Raw text to extract from"),
  model: z
    .string()
    .optional()
    .describe("Optional completion model id; defaults to the configured one"),
});

export type ExtractInput = z.infer<typeof extractInput>;

export const extractOutput = ExtractionResultSchema;
export type ExtractOutput = z.infer<typeof extractOutput>;

export const executeExtract = (
  args: ExtractInput,
  services: AgentToolServices,
  ctx: ToolCtx,
): ResultAsync<ExtractOutput, Error> =>
  services.extractionService.previewExtraction(
    args.text,
    args.model,
    ctx.traceId,
  );

export const extract = defineTool({
  name: "extract",
  description: extractDescription,
  input: extractInput,
  output: extractOutput,
  // Pure preview — performExtraction never touches the database.
  writes: false,
  mutating: false,
  execute: executeExtract,
});
