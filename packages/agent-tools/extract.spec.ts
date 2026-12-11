import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import type { ExtractionResult } from "@renkonos/graph";
import { executeExtract } from "./extract";
import type { AgentToolServices, ToolCtx } from "./types";

const ctx: ToolCtx = {
  workspaceId: "00000000-0000-4000-8000-000000000099",
  traceId: "trace-1",
};

const RESULT: ExtractionResult = {
  entities: [{ name: "Ada Lovelace", type: "Person", metadata: {} }],
  relations: [
    {
      fromName: "Ada Lovelace",
      toName: "Analytical Engine",
      type: "WORKED_ON",
      metadata: {},
    },
  ],
};

const makeServices = (
  previewExtraction: AgentToolServices["extractionService"]["previewExtraction"],
): AgentToolServices =>
  ({
    extractionService: {
      previewExtraction,
    } as unknown as AgentToolServices["extractionService"],
  }) as AgentToolServices;

describe("executeExtract", () => {
  it("returns the previewed entities and relations", async () => {
    const services = makeServices(() => okAsync(RESULT));
    const out = unwrapOr(
      await executeExtract(
        { text: "Ada Lovelace worked on the Analytical Engine." },
        services,
        ctx,
      ),
      { entities: [], relations: [] },
    );
    expect(out.entities[0]?.name).toBe("Ada Lovelace");
    expect(out.relations[0]?.type).toBe("WORKED_ON");
  });

  it("forwards text, model, and traceId to the service without persisting", async () => {
    const received: { text?: string; model?: string; traceId?: string } = {};
    const services = makeServices((text, model, traceId) => {
      received.text = text;
      received.model = model;
      received.traceId = traceId;
      return okAsync(RESULT);
    });

    await executeExtract({ text: "hello", model: "qwen3" }, services, ctx);

    expect(received.text).toBe("hello");
    expect(received.model).toBe("qwen3");
    expect(received.traceId).toBe("trace-1");
  });
});
