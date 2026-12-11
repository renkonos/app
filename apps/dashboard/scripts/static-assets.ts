/**
 * Hashed build assets: cached forever by the browser and gzipped once in
 * memory. Bun's `dir` routes cannot set headers, hence this small handler.
 */
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

export const IMMUTABLE = "public, max-age=31536000, immutable";

const COMPRESSIBLE = /\.(m?js|css|svg|json|html|txt|map)$/;

/** Every file under `dir`, keyed by its URL path (`/assets/x-123.js`). */
export const listAssetFiles = (root: string, dir: string): Set<string> =>
  new Set(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => `/${relative(root, join(entry.parentPath, entry.name))}`),
  );

const acceptsGzip = (req: Request): boolean =>
  /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "");

/**
 * Serves only paths the build emitted (no filesystem joins on user input).
 * Returns undefined for anything else so the caller can fall through.
 */
export const makeAssetHandler = (root: string, files: ReadonlySet<string>) => {
  const gzipped = new Map<string, Uint8Array<ArrayBuffer>>();
  const gzipOf = async (path: string): Promise<Uint8Array<ArrayBuffer>> => {
    const cached = gzipped.get(path);
    if (cached) return cached;
    const bytes = Bun.gzipSync(await Bun.file(join(root, path)).bytes());
    gzipped.set(path, bytes);
    return bytes;
  };

  return async (
    req: Request,
    pathname: string,
  ): Promise<Response | undefined> => {
    if (!files.has(pathname)) return undefined;
    const file = Bun.file(join(root, pathname));
    const headers: Record<string, string> = {
      "Cache-Control": IMMUTABLE,
      "Content-Type": file.type,
      Vary: "Accept-Encoding",
    };
    if (COMPRESSIBLE.test(pathname) && acceptsGzip(req)) {
      return new Response(await gzipOf(pathname), {
        headers: { ...headers, "Content-Encoding": "gzip" },
      });
    }
    return new Response(file, { headers });
  };
};
