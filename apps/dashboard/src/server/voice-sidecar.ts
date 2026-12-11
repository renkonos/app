import type { Settings } from "@renkonos/core";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { unwrapOrThrow } from "./services/unwrap";

/**
 * Server-only sidecar config loaders for the voice proxy routes. These are
 * plain functions (not server functions), so they must never be exported
 * from a module the client imports — TanStack Start's compiler only strips
 * `createServerFn` handlers, and a surviving plain export keeps
 * `SettingsLoader`'s `node:fs` import alive in the browser bundle.
 */

/** Resolved pocket-tts sidecar connection. Never sent to the client. */
export type TtsSidecarConfig = NonNullable<
  NonNullable<NonNullable<Settings["voice"]>["tts"]>["sidecar"]
>;

/** Resolved whisper.cpp sidecar connection. Never sent to the client. */
export type SttSidecarConfig = NonNullable<
  NonNullable<NonNullable<Settings["voice"]>["stt"]>["sidecar"]
>;

const STT_HOST_SIDECAR_URL = "http://localhost:8089";

const trimTrailingSlashes = (url: string): string => url.replace(/\/+$/, "");

/**
 * The compose hostname is correct for the containerized dashboard, while the
 * host-Vite workflow reaches the same published sidecar on localhost. Only
 * this known local endpoint gets a fallback; remote sidecars are untouched.
 */
export function getSttSidecarUrls(config: SttSidecarConfig): string[] {
  const configuredUrl = trimTrailingSlashes(config.url);
  try {
    const parsed = new URL(configuredUrl);
    const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    if (
      parsed.protocol === "http:" &&
      parsed.hostname === "stt-sidecar" &&
      port === "80"
    ) {
      return [configuredUrl, STT_HOST_SIDECAR_URL];
    }
  } catch {
    // Settings validation normally prevents this; keep the configured URL as
    // the only attempt if a test or caller supplies an invalid value.
  }
  return [configuredUrl];
}

/**
 * The configured TTS sidecar, or undefined when the feature is off. Shared by
 * the capability flag and the proxy route so both read the same source of
 * truth.
 */
export async function loadTtsSidecarConfig(): Promise<
  TtsSidecarConfig | undefined
> {
  const loader = new SettingsLoader();
  const settings = await unwrapOrThrow(loader.load());
  return settings.voice?.tts?.sidecar;
}

/** The configured STT sidecar, or undefined when dictation is off. */
export async function loadSttSidecarConfig(): Promise<
  SttSidecarConfig | undefined
> {
  const loader = new SettingsLoader();
  const settings = await unwrapOrThrow(loader.load());
  return settings.voice?.stt?.sidecar;
}
