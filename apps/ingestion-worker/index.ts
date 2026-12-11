import { logger, type Settings } from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { ExtractionService } from "@renkonos/graph";
import {
  bootstrapInferenceDefaults,
  createInferenceProvider,
  resolveExtractionProvider,
} from "@renkonos/inference";
import { IngestionJobWorker, IngestionService } from "@renkonos/ingestion";
import {
  ArtifactRepository,
  ChunkRepository,
  EmbeddingRepository,
  EntityRepository,
  IngestionJobRepository,
  initializeStorage,
  LlmModelRepository,
} from "@renkonos/storage";

const settingsWithCompletionProvider = (
  settings: Settings,
  provider: Settings["inference"]["provider"],
): Settings => ({
  ...settings,
  inference: {
    ...settings.inference,
    completionProvider: provider,
  },
});

function createExtractionInferenceProvider(
  settings: Settings,
  resolved: Parameters<typeof createInferenceProvider>[1],
) {
  const provider = resolveExtractionProvider(settings);
  const completionProvider =
    settings.inference.completionProvider ?? settings.inference.provider;
  return provider === completionProvider
    ? createInferenceProvider(settings, resolved)
    : createInferenceProvider(
        settingsWithCompletionProvider(settings, provider),
        resolved,
      );
}

async function loadSettings() {
  const settings = await new SettingsLoader().load().match(
    (loaded) => loaded,
    (error) => {
      throw error;
    },
  );

  initializeStorage(settings);
  logger.level = settings.logLevel;
  return settings;
}

function createWorker(
  settings: Settings,
  resolved: Parameters<typeof createInferenceProvider>[1],
) {
  const inference = createInferenceProvider(settings, resolved);
  const extractionInference = createExtractionInferenceProvider(
    settings,
    resolved,
  );
  const artifactRepo = new ArtifactRepository();
  const chunkRepo = new ChunkRepository();
  const embeddingRepo = new EmbeddingRepository();
  const entityRepo = new EntityRepository();
  const ingestionJobRepo = new IngestionJobRepository();
  const extractionService = new ExtractionService(settings, {
    chunkRepo,
    inference: extractionInference,
  });
  const ingestionService = new IngestionService(
    artifactRepo,
    chunkRepo,
    embeddingRepo,
    settings,
    { extractionService, inference, entityRepo },
  );
  return new IngestionJobWorker(ingestionJobRepo, ingestionService, {
    embeddingProvider: settings.inference.provider,
    extractionProvider: resolveExtractionProvider(settings),
  });
}

async function main() {
  const settings = await loadSettings();
  const llmModelRepo = new LlmModelRepository();
  const resolved = await bootstrapInferenceDefaults(
    llmModelRepo,
    settings,
    "ingestion.worker",
  );
  const worker = createWorker(settings, resolved);

  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  await worker.run(controller.signal);
}

main().catch((error) => {
  logger.error(
    { err: error instanceof Error ? error.message : String(error) },
    "ingestion.worker fatal",
  );
  process.exit(1);
});
