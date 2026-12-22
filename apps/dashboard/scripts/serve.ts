/**
 * Serves the built dashboard: static assets from dist/client, everything
 * else through the TanStack Start SSR handler (dist/server/server.js exports
 * a fetch handler but serves no static files).
 * Run after `bun run build`: bun run scripts/serve.ts
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { interruptLiveRuns } from "../src/server/agent/live-runs";
import { watchBuild } from "./build-drift";
import { listAssetFiles, makeAssetHandler } from "./static-assets";

// @ts-expect-error build artifact, no type declarations
const { default: handler } = (await import("../dist/server/server.js")) as {
  default: { fetch: (req: Request) => Promise<Response> };
};

const CLIENT_DIR = join(import.meta.dir, "../dist/client");

const clientEntries = readdirSync(CLIENT_DIR, { withFileTypes: true });

/**
 * Files under the build's top-level directories (`assets/` today) carry a
 * content hash in their names, so they are served immutable and gzipped.
 */
const serveAsset = makeAssetHandler(
  CLIENT_DIR,
  new Set(
    clientEntries
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => [
        ...listAssetFiles(CLIENT_DIR, join(CLIENT_DIR, entry.name)),
      ]),
  ),
);

/**
 * Files Vite copies from `public/` to the client root — favicons, manifest,
 * robots.txt, sw.js. A `dir` route cannot cover these: it answers `/*` with a
 * `404` instead of falling through, which would swallow every SSR route. So
 * they stay in `fetch`, matched against the set the build actually emitted
 * rather than joined onto the filesystem — which is what the previous `..`
 * check was there to defend.
 */
const ROOT_FILES = new Set(
  clientEntries.filter((entry) => entry.isFile()).map((entry) => entry.name),
);

const server = Bun.serve({
  port: Number(process.env.PORT ?? 4860),
  hostname: process.env.HOST ?? "0.0.0.0",
  async fetch(req, server) {
    const { pathname } = new URL(req.url);
    const name = pathname.slice(1);
    const isRead = req.method === "GET" || req.method === "HEAD";
    const asset = isRead ? await serveAsset(req, pathname) : undefined;
    if (asset) return asset;
    if (
      (req.method === "GET" || req.method === "HEAD") &&
      ROOT_FILES.has(name)
    ) {
      return new Response(Bun.file(join(CLIENT_DIR, name)));
    }
    // Bun's default 10s idle timeout closes the connection mid-response
    // if the stream goes quiet that long. A cold-start Ollama model load
    // can take well over 10s before the first token, which was surfacing
    // to the browser as ERR_INCOMPLETE_CHUNKED_ENCODING. Disable it for
    // the chat stream, which owns its own lifecycle via AbortSignal.
    if (pathname === "/api/chat/stream") {
      server.timeout(req, 0);
    }
    return handler.fetch(req);
  },
});

console.log(`dashboard serving at http://${server.hostname}:${server.port}`);

/** Saves what the running chat turns have so far, then exits. */
const exitAfterRuns = async (code: number): Promise<never> => {
  await interruptLiveRuns();
  return process.exit(code);
};

process.once("SIGTERM", () => void exitAfterRuns(0));
process.once("SIGINT", () => void exitAfterRuns(0));

const exitForRestart = (): void => {
  console.log("dist/ was rebuilt; exiting so the supervisor restarts on it");
  void exitAfterRuns(1);
};

await watchBuild({
  entry: join(import.meta.dir, "../dist/server/server.js"),
  onRebuilt: exitForRestart,
});
