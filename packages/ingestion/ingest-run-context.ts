import type {
  InferenceTelemetry,
  WorkerHeartbeatMetadata,
} from "@renkonos/core";

/** Threaded through ingest phases so worker jobs emit durable telemetry. */
export type IngestionRunContext = {
  jobId: string;
  telemetry: InferenceTelemetry;
  heartbeat: WorkerHeartbeatMetadata;
  artifactId?: string;
  embeddingProvider?: string;
  extractionProvider?: string;
};
