import { describe, expect, it } from "bun:test";
import { errAsync, isOk, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import type { ArtifactIngestRepoDeps } from "./artifact-ingest-repo";
import type { AgentToolServices, ToolCtx } from "./types";

const TEST_WORKSPACE_ID = "00000000-0000-4000-8000-000000000099";

const FILES = [
  { path: "src/a.ts", rawUrl: "https://raw/a.ts", size: 1 },
  { path: "src/b.ts", rawUrl: "https://raw/b.ts", size: 1 },
  { path: "src/c.ts", rawUrl: "https://raw/c.ts", size: 1 },
];

type ListRepoFiles = NonNullable<ArtifactIngestRepoDeps["listRepoFiles"]>;

const stubListRepoFiles: ListRepoFiles = () =>
  okAsync({
    owner: "owner",
    repo: "repo",
    ref: "main",
    files: FILES,
    matched: FILES.length,
    truncated: false,
  });

const makeServices = (
  enqueue: AgentToolServices["ingestionJobRepo"]["enqueue"],
): AgentToolServices =>
  ({
    settings: SettingsSchema.parse({}),
    workspaceRepo: {
      findById: () => okAsync(null),
    } as unknown as AgentToolServices["workspaceRepo"],
    llmModelRepo: {
      getDefault: () => okAsync({ modelId: "embeddinggemma:300m" }),
      list: () => okAsync([]),
    } as unknown as AgentToolServices["llmModelRepo"],
    evalRunRepo: {} as AgentToolServices["evalRunRepo"],
    ingestionJobRepo: {
      enqueue,
    } as unknown as AgentToolServices["ingestionJobRepo"],
  }) as AgentToolServices;

const ctx: ToolCtx = { workspaceId: TEST_WORKSPACE_ID };

describe("executeArtifactIngestRepo", () => {
  it("partitions successes and failures instead of failing the whole batch", async () => {
    const { executeArtifactIngestRepo } = await import(
      "./artifact-ingest-repo"
    );
    const enqueued: unknown[] = [];
    const services = makeServices(({ input }) => {
      enqueued.push(input);
      return input.kind === "web" && input.url === "https://raw/b.ts"
        ? errAsync(new Error("enqueue boom"))
        : okAsync({
            deduped: false,
            job: { id: "job", status: "queued" },
          } as never);
    });

    const result = await executeArtifactIngestRepo(
      { repoUrl: "owner/repo" },
      services,
      ctx,
      { listRepoFiles: stubListRepoFiles },
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.enqueued).toBe(2);
    expect(result.value.failed).toBe(1);
    expect(result.value.files).toEqual(["src/a.ts", "src/c.ts"]);
    expect(result.value.failures).toEqual([
      { path: "src/b.ts", error: "enqueue boom" },
    ]);
    expect(enqueued[0]).toMatchObject({
      kind: "web",
      title: "repo/src/a.ts",
      metadata: {
        source: "github",
        repo: "owner/repo",
        ref: "main",
        path: "src/a.ts",
      },
    });
  });
});
