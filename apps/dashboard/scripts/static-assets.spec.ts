import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IMMUTABLE, listAssetFiles, makeAssetHandler } from "./static-assets";

const root = mkdtempSync(join(tmpdir(), "assets-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
await Bun.write(
  join(root, "assets/app-abc.js"),
  "console.log('hi');".repeat(50),
);
await Bun.write(
  join(root, "assets/img/logo-abc.png"),
  new Uint8Array([1, 2, 3]),
);

const serve = makeAssetHandler(
  root,
  listAssetFiles(root, join(root, "assets")),
);
const get = (path: string, encoding = "") =>
  serve(
    new Request(`http://x${path}`, {
      headers: { "accept-encoding": encoding },
    }),
    path,
  );

test("lists nested build files by URL path", () => {
  expect(listAssetFiles(root, join(root, "assets"))).toEqual(
    new Set(["/assets/app-abc.js", "/assets/img/logo-abc.png"]),
  );
});

test("gzips text assets for gzip clients and marks them immutable", async () => {
  const res = await get("/assets/app-abc.js", "gzip, br");
  expect(res?.headers.get("content-encoding")).toBe("gzip");
  expect(res?.headers.get("cache-control")).toBe(IMMUTABLE);
  const body = new Uint8Array((await res?.arrayBuffer()) ?? new ArrayBuffer(0));
  expect(new TextDecoder().decode(Bun.gunzipSync(body))).toStartWith(
    "console.log",
  );
});

test("serves binaries and non-gzip clients uncompressed", async () => {
  expect(
    (await get("/assets/img/logo-abc.png", "gzip"))?.headers.get(
      "content-encoding",
    ),
  ).toBeNull();
  expect(
    (await get("/assets/app-abc.js"))?.headers.get("content-encoding"),
  ).toBeNull();
});

test("falls through for paths the build did not emit", async () => {
  expect(await get("/assets/../../etc/passwd")).toBeUndefined();
  expect(await get("/chat")).toBeUndefined();
});
