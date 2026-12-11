#!/usr/bin/env bun

/**
 * Re-embed the corpus from stored chunk text with the currently-resolved
 * embedding model/provider (#163). Use after switching embedding models — for
 * a dimension change, run `db:retype-vectors` first, then this.
 *
 * Usage (from repo root):
 *   bun run db:reembed                       # every workspace, only stale chunks
 *   bun run db:reembed --workspace <id>      # one workspace
 *   bun run db:reembed --force               # re-embed every chunk (in-place)
 *   bun run db:reembed --batch 64            # batch size (default 128)
 */

import { isErr } from "@onrails/result";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import {
  createInferenceProvider,
  resolveInferenceDefaults,
} from "@renkonos/inference";
import {
  ChunkRepository,
  closeStorage,
  EmbeddingRepository,
  EntityRepository,
  initializeStorage,
  LlmModelRepository,
  WorkspaceRepository,
} from "@renkonos/storage";
import { reembedCorpus } from "../reembed";

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const force = argv.includes("--force");
const workspaceArg = flag("--workspace");
const batchArg = flag("--batch");
const batchSize = batchArg ? Number(batchArg) : undefined;

const loaded = await new SettingsLoader().load();
if (isErr(loaded)) {
  console.error("Failed to load settings:", loaded.error.message);
  process.exit(1);
}
const settings = loaded.value;
initializeStorage(settings);

const llmRepo = new LlmModelRepository();
const resolved = await resolveInferenceDefaults(llmRepo, settings).unwrapOr({});
const inference = createInferenceProvider(settings, resolved);

const modelResult = inference.getDefaultEmbeddingModel();
if (isErr(modelResult)) {
  console.error("No embedding model resolved:", modelResult.error.message);
  console.error(
    "Set inference.embeddingModel (and inference.embeddingProvider) in settings.",
  );
  await closeStorage();
  process.exit(1);
}
const embeddingModel = modelResult.value;
const embeddingProvider =
  settings.inference.embeddingProvider ?? settings.inference.provider;

let workspaceIds: string[];
if (workspaceArg) {
  workspaceIds = [workspaceArg];
} else {
  const list = await new WorkspaceRepository().list();
  if (isErr(list)) {
    console.error("Failed to list workspaces:", list.error.message);
    await closeStorage();
    process.exit(1);
  }
  workspaceIds = list.value.map((w) => w.id);
}

console.log(
  `Re-embedding ${workspaceIds.length} workspace(s) with "${embeddingModel}" (${embeddingProvider})${force ? " [force]" : ""}`,
);

const summary = await reembedCorpus(
  {
    chunkRepo: new ChunkRepository(),
    embeddingRepo: new EmbeddingRepository(),
    entityRepo: new EntityRepository(),
    inference,
    embeddingModel,
    embeddingProvider,
  },
  { workspaceIds, force, batchSize, log: (m) => console.log(m) },
);

console.log("\nDone:");
console.log("workspaces:", summary.workspaces);
console.log("chunks re-embedded:", summary.chunksReembedded);
console.log("chunk failures:", summary.chunkFailures);
console.log("entities re-embedded:", summary.entitiesReembedded);

await closeStorage();
process.exit(summary.chunkFailures > 0 ? 1 : 0);
