import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isOk, okAsync } from "@onrails/result";
import type { Artifact, Chunk, Settings } from "@renkonos/core";
import {
  originalPath,
  uploadStagingPath,
  uploadsDir,
} from "@renkonos/core/uploads";
import type { InferenceProvider } from "@renkonos/inference";
import type {
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
} from "@renkonos/storage";
import type { WebFetcher } from "@renkonos/web";
import { IngestionService, type IngestOriginal } from "./ingestion-service";

const WS = "00000000-0000-4000-8000-000000000099";

const HOME_BEFORE = process.env.RENKONOS_HOME;
let testHome: string;
beforeAll(async () => {
  testHome = await mkdtemp(join(tmpdir(), "renkonos-originals-spec-"));
  process.env.RENKONOS_HOME = testHome;
});
afterAll(async () => {
  await rm(testHome, { recursive: true, force: true });
  if (HOME_BEFORE === undefined) delete process.env.RENKONOS_HOME;
  else process.env.RENKONOS_HOME = HOME_BEFORE;
});

type SetOriginalCall = { sourcePath: string; mimeType: string };

type MakeServiceOptions = { existingSourcePath?: string | null };

/**
 * Stubs the persistence boundary: createWithChunks echoes the artifact
 * (optionally pre-marked with a sourcePath, modeling a resumed row), and
 * embedding/extraction see zero chunks so the slow phases no-op.
 */
function makeService(opts: MakeServiceOptions = {}) {
  const setOriginalCalls: SetOriginalCall[] = [];
  const artifactRepo = {
    createWithChunks: (artifact: Artifact, chunks: Chunk[]) =>
      okAsync({
        artifact: { ...artifact, sourcePath: opts.existingSourcePath ?? null },
        chunks,
        isNew: true,
      }),
    setOriginal: (
      _id: string,
      _ws: string,
      sourcePath: string,
      mimeType: string,
    ) => {
      setOriginalCalls.push({ sourcePath, mimeType });
      return okAsync(undefined);
    },
  } as unknown as ArtifactRepository;

  const service = new IngestionService(
    artifactRepo,
    {} as unknown as ChunkRepository,
    {
      insertMany: () => okAsync(undefined),
    } as unknown as EmbeddingRepository,
    {
      inference: { provider: "ollama" },
      web: {},
    } as unknown as Settings,
    {
      inference: {} as unknown as InferenceProvider,
      webFetcher: {} as unknown as WebFetcher,
    },
  );
  return { service, setOriginalCalls };
}

const ingestWithOriginal = (
  service: IngestionService,
  original: IngestOriginal | undefined,
) =>
  service.ingest({
    workspaceId: WS,
    title: "T",
    type: "markdown",
    content: "", // zero chunks → embed/extract phases no-op
    embeddingModel: "stub-model",
    original,
  });

async function stageFile(contents: string): Promise<string> {
  await mkdir(uploadsDir(), { recursive: true });
  const path = uploadStagingPath(crypto.randomUUID());
  await writeFile(path, contents);
  return path;
}

describe("IngestionService originals persistence (#196)", () => {
  beforeEach(async () => {
    await rm(join(testHome, "originals"), { recursive: true, force: true });
  });

  test("copies staged bytes to originals/<id>.<ext> and records the row", async () => {
    const { service, setOriginalCalls } = makeService();
    const stagedPath = await stageFile("%PDF-1.7 body");

    const result = await ingestWithOriginal(service, {
      stagedPath,
      mimeType: "application/pdf",
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    const { artifact, warnings } = result.value;
    const expected = originalPath(artifact.id, "pdf");
    expect(warnings).toEqual([]);
    expect(artifact.sourcePath).toBe(expected);
    expect(artifact.mimeType).toBe("application/pdf");
    expect(setOriginalCalls).toEqual([
      { sourcePath: expected, mimeType: "application/pdf" },
    ]);
    expect(await Bun.file(expected).text()).toBe("%PDF-1.7 body");
    // Upload path: staged file untouched — the job worker's finalize owns it.
    expect(await Bun.file(stagedPath).exists()).toBe(true);
  });

  test("cleanupStaged removes the staged file after promoting (web path)", async () => {
    const { service } = makeService();
    const stagedPath = await stageFile("# md original");

    const result = await ingestWithOriginal(service, {
      stagedPath,
      mimeType: "text/markdown",
      cleanupStaged: true,
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(
      await Bun.file(originalPath(result.value.artifact.id, "md")).text(),
    ).toBe("# md original");
    expect(await Bun.file(stagedPath).exists()).toBe(false);
  });

  test("missing staged file degrades to original_persist_failed warning", async () => {
    const { service, setOriginalCalls } = makeService();

    const result = await ingestWithOriginal(service, {
      stagedPath: uploadStagingPath("does-not-exist"),
      mimeType: "application/pdf",
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.warnings.map((w) => w.code)).toEqual([
      "original_persist_failed",
    ]);
    expect(result.value.artifact.sourcePath).toBeNull();
    expect(setOriginalCalls).toEqual([]);
  });

  test("non-persistable mime types are ignored", async () => {
    const { service, setOriginalCalls } = makeService();
    const stagedPath = await stageFile("plain text");

    const result = await ingestWithOriginal(service, {
      stagedPath,
      mimeType: "text/plain",
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.warnings).toEqual([]);
    expect(result.value.artifact.sourcePath).toBeNull();
    expect(setOriginalCalls).toEqual([]);
  });

  test("resumed artifact that already has an original is left alone", async () => {
    const { service, setOriginalCalls } = makeService({
      existingSourcePath: "/somewhere/originals/existing.pdf",
    });
    const stagedPath = await stageFile("%PDF-1.7 new bytes");

    const result = await ingestWithOriginal(service, {
      stagedPath,
      mimeType: "application/pdf",
      cleanupStaged: true,
    });

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.value.artifact.sourcePath).toBe(
      "/somewhere/originals/existing.pdf",
    );
    expect(setOriginalCalls).toEqual([]);
    // Staged file still honors cleanup even when nothing was promoted.
    expect(await Bun.file(stagedPath).exists()).toBe(false);
  });
});
