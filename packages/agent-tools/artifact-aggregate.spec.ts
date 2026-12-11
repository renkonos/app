import { describe, expect, it } from "bun:test";
import { okAsync, unwrapOr } from "@onrails/result";
import type { ArtifactWindowFilter } from "@renkonos/storage";
import {
  type ArtifactAggregateOutput,
  artifactAggregateInput,
  executeArtifactAggregate,
} from "./artifact-aggregate";
import type { AgentToolServices, ToolCtx } from "./types";

const ctx: ToolCtx = { workspaceId: "00000000-0000-4000-8000-000000000099" };

const fallback: ArtifactAggregateOutput = {
  groups: [],
  total: 0,
  truncated: false,
};

type AggregateCall = { groupBy: string; filter: ArtifactWindowFilter };

const servicesRecording = (calls: AggregateCall[]) =>
  ({
    artifactRepo: {
      aggregate: (
        _ws: string,
        groupBy: string,
        filter: ArtifactWindowFilter,
      ) => {
        calls.push({ groupBy, filter });
        return okAsync({
          groups: [{ key: "note", count: 3 }],
          total: 3,
          truncated: false,
        });
      },
    },
  }) as unknown as AgentToolServices;

describe("artifact_aggregate input", () => {
  it("accepts a bare date as well as a full ISO timestamp", () => {
    expect(
      artifactAggregateInput.safeParse({ groupBy: "type", since: "2026-03-01" })
        .success,
    ).toBe(true);
    expect(
      artifactAggregateInput.safeParse({
        groupBy: "type",
        since: "2026-03-01T12:00:00.000Z",
      }).success,
    ).toBe(true);
  });

  it("rejects a string that isn't a date at all", () => {
    expect(
      artifactAggregateInput.safeParse({ groupBy: "type", since: "last March" })
        .success,
    ).toBe(false);
  });

  it("rejects an unknown groupBy", () => {
    expect(
      artifactAggregateInput.safeParse({ groupBy: "createdAt:hour" }).success,
    ).toBe(false);
  });

  it("accepts the occurredAt buckets and the timeField switch", () => {
    expect(
      artifactAggregateInput.safeParse({ groupBy: "occurredAt:month" }).success,
    ).toBe(true);
    expect(
      artifactAggregateInput.safeParse({
        groupBy: "type",
        timeField: "occurred",
      }).success,
    ).toBe(true);
    expect(
      artifactAggregateInput.safeParse({
        groupBy: "type",
        timeField: "made-up",
      }).success,
    ).toBe(false);
  });
});

describe("executeArtifactAggregate", () => {
  it("passes groupBy and parsed dates through to the repository", async () => {
    const calls: AggregateCall[] = [];
    const out = unwrapOr(
      await executeArtifactAggregate(
        {
          groupBy: "createdAt:month",
          since: "2026-03-01",
          types: ["note"],
        },
        servicesRecording(calls),
        ctx,
      ),
      fallback,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.groupBy).toBe("createdAt:month");
    expect(calls[0]?.filter.since?.toISOString()).toBe(
      "2026-03-01T00:00:00.000Z",
    );
    expect(calls[0]?.filter.until).toBeUndefined();
    expect(calls[0]?.filter.types).toEqual(["note"]);
    expect(calls[0]?.filter.timeField).toBeUndefined();
    expect(out.total).toBe(3);
  });

  it("forwards timeField so the repo windows on event time", async () => {
    const calls: AggregateCall[] = [];
    await executeArtifactAggregate(
      {
        groupBy: "occurredAt:month",
        since: "2019-01-01",
        timeField: "occurred",
      },
      servicesRecording(calls),
      ctx,
    );

    expect(calls[0]?.groupBy).toBe("occurredAt:month");
    expect(calls[0]?.filter.timeField).toBe("occurred");
  });
});
