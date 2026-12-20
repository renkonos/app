# Binary distributables (feasibility)

Can the RenkonOS apps ship as standalone single-file binaries (à la GitHub
Release downloads) via `bun build --compile`? **Partly yes — proven, not yet
wired.** This doc records the recipe and the caveats so it can be picked up
later.

## TL;DR

| App | Single binary? | Notes |
|-----|:--:|-------|
| `ingestion-worker` | ✅ | compiles + boots with the flags below |
| `mcp-server` | ✅ | compiles + boots with the flags below |
| `web-extractor` | ✅ | **verified booting** (health 200) with the flags below |
| `dashboard` | ❌ | TanStack SSR server + client asset dir — ship as image or `dist` tarball |
| `migrate` | ❌ | `resolveMigrationsFolder` walks the filesystem for drizzle `.sql`; embedded files aren't found without a code change |

**A binary is not turnkey.** Every app still needs an external
Postgres+pgvector and Ollama/OpenRouter reachable at runtime. Binaries are
"drop-in CLIs for an operator who already has the infra"; container images
(see the README Docker section) remain the turnkey path.

## The recipe

Two build-time blockers surface only at runtime (the compile itself always
succeeds), both fixable with build flags — no app source changes:

1. **pino worker transport.** `packages/core/logger.ts` uses the `pino-pretty`
   transport when `NODE_ENV !== "production"`. That transport spawns a
   `thread-stream` worker whose worker file isn't embedded in the binary →
   `Cannot find package 'real-require'`. Fix: bake `NODE_ENV=production` in at
   build time so the transport is `undefined` (sync JSON logging).

2. **pdfjs `DOMMatrix`.** `@renkonos/web` pulls `pdf-parse` → `pdfjs-dist`,
   which evaluates `new DOMMatrix()` at module top-level. `DOMMatrix` is a
   browser global, undefined in the compiled runtime → `ReferenceError` at
   import. Fix: a `--banner` shim that defines stub `DOMMatrix`/`ImageData`/
   `Path2D` globals.

```bash
bun build apps/web-extractor/index.ts --compile \
  --define 'process.env.NODE_ENV="production"' \
  --banner 'globalThis.DOMMatrix=globalThis.DOMMatrix||class DOMMatrix{constructor(){}multiplySelf(){return this}translateSelf(){return this}scaleSelf(){return this}};globalThis.ImageData=globalThis.ImageData||class ImageData{};globalThis.Path2D=globalThis.Path2D||class Path2D{};' \
  --outfile dist/web-extractor

# runs standalone: WEB_EXTRACTOR_TOKEN=… PORT=4862 ./dist/web-extractor
```

Cross-compilation uses `--target`, e.g. `--target=bun-linux-x64`,
`bun-linux-arm64`, `bun-darwin-x64`, `bun-darwin-arm64`.

## Caveats to resolve before shipping

- **PDF correctness (DOMMatrix shim).** Parity-tested: text-layer PDF extraction
  with the compiled `DOMMatrix` stub matches native Bun output for single- and
  multi-page fixtures with positioned glyphs
  (`pdf-binary-parity.spec.ts`). The shim is sufficient for RenkonOS's use case
  (text layer → chunking/embeddings). It does **not** help scanned/image PDFs
  (still unsupported — no OCR).
- **PDF in compiled binaries (separate blocker).** Even with the DOM shim,
  `bun build --compile` on `extract-cli` fails PDF parsing because
  `pdf.worker.mjs` is not embedded (`Setting up fake worker failed`). Release
  binaries still spawn interpreted `bun extract-cli.ts` children for isolated
  parsing, so PDF ingestion works when Bun + repo/snapshot files are present on
  `PATH`. Fully self-contained compiled PDF extraction needs bundling the worker.
- **Native addons need every platform installed.** `build-binaries.ts`
  cross-compiles all targets on one host, and a binary embeds only the native
  packages that are installed. Install with `bun install --os='*' --cpu='*'`
  first. The script refuses to build if anydoc's package for a target is
  missing. v0.2.0 shipped without them, and three of its four builds crashed
  on boot.
- **`@napi-rs/canvas` warning.** jsdom logs a harmless "cannot load
  @napi-rs/canvas" on startup; it degrades gracefully (no `<canvas>` support).
- **migrate + dashboard** need a non-binary distribution (SQL tarball / embed,
  and a `dist` tarball or container respectively).

## Suggested next step (if revived)

Add a GH Actions release job, gated on `v*` tags: cross-compile the three
backend apps for linux+darwin × x64+arm64 with the flags above, then attach
the binaries to the GitHub Release. Keep `dashboard`/`migrate` on the
container path.

**Status:** wired in `.github/workflows/release.yml`. It runs on pushes to
`main` in `renkonos/app`: when the `package.json` version has no `v<version>`
tag yet, it builds the binaries and publishes a GitHub Release with the matching
`CHANGELOG.md` section. release-please sets the version from conventional
commits (`feat` → minor, `fix` → patch while below 1.0).
