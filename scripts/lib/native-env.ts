/**
 * Translates a prod `.env.prod` into the environment the app services get when
 * they run natively on the host instead of inside the compose network.
 *
 * Compose gives every app container the `x-renkonos-env` anchor in
 * `iac/docker-compose.prod-gpu.yml`: docker-network hostnames (`postgres`,
 * `reranker`, ...) that only resolve inside that network. Natively those same
 * services are reached on the loopback ports compose publishes, so each such
 * value is rewritten to `127.0.0.1:<published port>`. `native-env.spec.ts`
 * fails when the key set drifts from the compose anchor.
 */

import { fromNullable, type Maybe, unwrapOr } from "@onrails/maybe";
import { toResult } from "@onrails/maybe/interop";
import { $, map, ok, type Result, tryGen } from "@onrails/result";

export type Env = Readonly<Record<string, string>>;

/** A compose service reachable from the host on a published loopback port. */
type Endpoint = {
  readonly host: string;
  readonly containerPort: number;
  readonly hostPort: number;
};

const LOOPBACK = "127.0.0.1";

const endpoints = (prod: Env): readonly Endpoint[] => [
  { host: "postgres", containerPort: 5432, hostPort: 5432 },
  { host: "web-extractor", containerPort: 4862, hostPort: 4862 },
  { host: "reranker", containerPort: 80, hostPort: 8085 },
  { host: "extraction-sidecar", containerPort: 80, hostPort: 8086 },
  { host: "resolution-sidecar", containerPort: 80, hostPort: 8087 },
  { host: "tts-sidecar", containerPort: 80, hostPort: 8088 },
  { host: "stt-sidecar", containerPort: 80, hostPort: 8089 },
  { host: "browser", containerPort: 3000, hostPort: 3000 },
  { host: "ollama", containerPort: 11434, hostPort: 11434 },
  {
    host: "searxng",
    containerPort: 8080,
    hostPort: Number(prod.SEARXNG_PORT ?? 8888),
  },
];

const findEndpoint = (prod: Env, host: string): Maybe<Endpoint> =>
  fromNullable(endpoints(prod).find((e) => e.host === host));

const url = (prod: Env, host: string): Result<string, Error> =>
  map(
    toResult(
      findEndpoint(prod, host),
      () => new Error(`unknown compose service: ${host}`),
    ),
    (e) => `http://${LOOPBACK}:${e.hostPort}`,
  );

/** `postgres:5432` -> `127.0.0.1:5432`, `host.docker.internal` -> loopback. */
export const rewriteHosts = (prod: Env, value: string): string =>
  endpoints(prod).reduce(
    (acc, e) =>
      acc.replaceAll(
        `//${e.host}:${e.containerPort}`,
        `//${LOOPBACK}:${e.hostPort}`,
      ),
    value.replaceAll("//host.docker.internal", `//${LOOPBACK}`),
  );

/** Unset and empty are the same absence, as in compose's `${VAR:-default}`. */
const present = (prod: Env, key: string): Maybe<string> =>
  fromNullable(prod[key] || undefined);

const required = (prod: Env, key: string): Result<string, Error> =>
  toResult(
    present(prod, key),
    () => new Error(`${key} is required in .env.prod`),
  );

/** Passthrough with a default, host-rewritten (mirrors `${VAR:-default}`). */
const passthrough = (prod: Env, key: string, fallback = ""): string =>
  rewriteHosts(prod, unwrapOr(present(prod, key), fallback));

/** Everything that points at another service, or is a required secret. */
const wiredEnv = (prod: Env): Result<Env, Error> =>
  tryGen(() =>
    ok({
      DATABASE_URL: `postgres://postgres:${$(required(prod, "POSTGRES_PASSWORD"))}@${LOOPBACK}:5432/postgres`,
      RENKONOS_WEB_EXTRACTOR_URL: $(url(prod, "web-extractor")),
      RENKONOS_WEB_EXTRACTOR_TOKEN: $(required(prod, "WEB_EXTRACTOR_TOKEN")),
      RENKONOS_API_KEY: $(required(prod, "RENKONOS_API_KEY")),
      RENKONOS_RERANKER_URL: $(url(prod, "reranker")),
      RENKONOS_RERANKER_TOKEN: $(required(prod, "RENKONOS_RERANKER_TOKEN")),
      RENKONOS_EXTRACTION_SIDECAR_URL: $(url(prod, "extraction-sidecar")),
      RENKONOS_EXTRACTION_SIDECAR_TOKEN: $(
        required(prod, "RENKONOS_EXTRACTION_SIDECAR_TOKEN"),
      ),
      RENKONOS_SPLINK_URL: $(url(prod, "resolution-sidecar")),
      RENKONOS_SPLINK_TOKEN: $(required(prod, "RENKONOS_SPLINK_TOKEN")),
      RENKONOS_STT_SIDECAR_URL: $(url(prod, "stt-sidecar")),
      RENKONOS_STT_SIDECAR_TOKEN: $(
        required(prod, "RENKONOS_STT_SIDECAR_TOKEN"),
      ),
    }),
  );

/** Optional operator settings plus constants compose hard-codes. */
const tunedEnv = (prod: Env): Env => ({
  NODE_ENV: "production",
  RENKONOS_INFERENCE_PROVIDER: "ollama",
  RENKONOS_RERANKER_MODEL: "bge-reranker-v2-m3",
  RENKONOS_EXTRACTION_SIDECAR_MODEL: "urchade/gliner_multi-v2.1",
  RENKONOS_OLLAMA_HOST: passthrough(
    prod,
    "RENKONOS_OLLAMA_HOST",
    `http://${LOOPBACK}:11434`,
  ),
  RENKONOS_LOG_LEVEL: passthrough(prod, "RENKONOS_LOG_LEVEL", "info"),
  RENKONOS_AUTH_SECRET: passthrough(prod, "RENKONOS_AUTH_SECRET"),
  RENKONOS_OPENROUTER_API_KEY: passthrough(prod, "RENKONOS_OPENROUTER_API_KEY"),
  RENKONOS_TTS_SIDECAR_URL: passthrough(prod, "RENKONOS_TTS_SIDECAR_URL"),
  RENKONOS_TTS_SIDECAR_TOKEN: passthrough(prod, "RENKONOS_TTS_SIDECAR_TOKEN"),
  RENKONOS_TTS_SIDECAR_VOICE: passthrough(
    prod,
    "RENKONOS_TTS_SIDECAR_VOICE",
    "alba",
  ),
  RENKONOS_BROWSER_CDP_ENDPOINT: passthrough(
    prod,
    "RENKONOS_BROWSER_CDP_ENDPOINT",
  ),
  RENKONOS_BROWSER_CDP_TOKEN: passthrough(prod, "RENKONOS_BROWSER_CDP_TOKEN"),
  RENKONOS_BROWSER_BACKEND: passthrough(prod, "RENKONOS_BROWSER_BACKEND"),
  RENKONOS_BROWSER_BELT_PATH: passthrough(prod, "RENKONOS_BROWSER_BELT_PATH"),
  RENKONOS_BROWSER_EXECUTABLE: passthrough(prod, "RENKONOS_BROWSER_EXECUTABLE"),
  RENKONOS_SEARCH_PROVIDER: passthrough(prod, "RENKONOS_SEARCH_PROVIDER"),
  RENKONOS_SEARXNG_URL: passthrough(prod, "RENKONOS_SEARXNG_URL"),
  RENKONOS_BRAVE_API_KEY: passthrough(prod, "RENKONOS_BRAVE_API_KEY"),
  RENKONOS_TAVILY_API_KEY: passthrough(prod, "RENKONOS_TAVILY_API_KEY"),
  RENKONOS_SEARCH_MAX_RESULTS: passthrough(prod, "RENKONOS_SEARCH_MAX_RESULTS"),
});

/**
 * The shared app environment — one entry per key of compose's
 * `x-renkonos-env` anchor. Keys compose hard-codes stay hard-coded here (the
 * container never read `RENKONOS_RERANKER_URL` & co. from `.env.prod`, so
 * neither does the native service). `Err` names the first missing secret.
 */
export const toNativeEnv = (prod: Env): Result<Env, Error> =>
  map(wiredEnv(prod), (wired) => ({ ...tunedEnv(prod), ...wired }));

/**
 * One line per entry in systemd `EnvironmentFile=` syntax. Values are always
 * double-quoted so `#`, spaces and `=` survive; systemd does no `$` expansion
 * in env files, so only `\` and `"` need escaping.
 */
export const renderEnvFile = (env: Env): string =>
  `${Object.entries(env)
    .map(
      ([key, value]) =>
        `${key}="${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`,
    )
    .join("\n")}\n`;
