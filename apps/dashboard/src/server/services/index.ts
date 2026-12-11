// The client-facing surface widens the enqueue result unions with the
// client-only `enqueue_empty_response` failure (synthesized by the fetch
// helpers in `~/server/response` when a server fn deserializes to nothing).
// These explicit re-exports take precedence over the narrower server-side
// types star-exported from `./dto`.
export type {
  BatchIngestWebClientResult as BatchIngestWebResult,
  EnqueueIngestWebClientResult as EnqueueIngestWebResult,
  UploadArtifactsClientResult as UploadArtifactsResult,
} from "~/server/response";
export * from "./api-keys";
export * from "./artifacts";
export * from "./auth-status";
export * from "./build-info";
export * from "./conversations";
export * from "./dto";
export * from "./entities-graph";
export * from "./eval-launch";
export * from "./eval-runs";
export * from "./host-addresses";
export * from "./ingestion";
export * from "./llm-models";
export * from "./llm-provider-status";
export * from "./merges";
export * from "./podcast-launch";
export * from "./settings";
export * from "./tls-cert";
export * from "./workspace-drift";
export * from "./workspace-shape";
export * from "./workspace-stats";
export * from "./workspaces";
