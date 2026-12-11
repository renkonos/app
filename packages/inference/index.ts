import { err, errAsync, ok, okAsync } from "@onrails/result";

export * from "./catalog-bootstrap";
export * from "./claude-cli-provider";
export * from "./embedding-prefix";
export * from "./factory";
export * from "./hybrid-provider";
export * from "./model-catalog";
export * from "./ollama-provider";
export * from "./openai-compatible-provider";
export * from "./openrouter-provider";
export * from "./podcast-script";
export * from "./provider";
export * from "./provider-defaults";
export { resolveExtractionProvider } from "./provider-defaults";

export { err, errAsync, ok, okAsync };
