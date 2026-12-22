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
succeeds). `build-binaries.ts` handles both, with no app source changes:

1. **pino worker transport.** `packages/core/logger.ts` uses the `pino-pretty`
   transport when `NODE_ENV !== "production"`. That transport spawns a
   `thread-stream` worker whose worker file isn't embedded in the binary →
   `Cannot find package 'real-require'`. Fix: bake `NODE_ENV=production` in at
   build time so the transport is `undefined` (sync JSON logging).

2. **pdfjs `DOMMatrix`.** `@renkonos/web` pulls `pdf-parse` → `pdfjs-dist`,
   which evaluates `new DOMMatrix()` at module top-level. `DOMMatrix` is a
   browser global, undefined in the compiled runtime → `ReferenceError` at
   import. Fix: a build plugin adds an import of
   `packages/content-extract/compiled-dom-preload.ts` to the top of each entry
   file. It defines stub `DOMMatrix`/`ImageData`/`Path2D` globals. (`--aot`
   rejects the `--banner` flag that did this before.)

```bash
BINARY_TARGETS=bun-linux-x64 bun run build:binaries

# runs standalone:
WEB_EXTRACTOR_TOKEN=… PORT=4862 ./dist/binaries/linux-x64/renkonos-web-extractor
```

`BINARY_TARGETS` is a comma-separated list of `bun-linux-x64`,
`bun-linux-arm64`, `bun-darwin-x64` and `bun-darwin-arm64`. The default is all
four.

## AOT and bytecode

`build-binaries.ts` picks the mode for each target:

- **AOT** (`--aot`, machine code at build time) for a Linux target built on that
  same platform. AOT cannot cross-compile, so in the release job only
  `linux-x64` gets it.
- **Bytecode** (`--bytecode`) for every other target. It cross-compiles.

Measured on 2026-12-22 with Bun 1.5.0. Linux is an arm64 container with 4 CPUs,
macOS is an arm64 laptop under other load. Values are medians. Memory is private
memory: `Private_Dirty` on Linux, `footprint` on macOS.

| | from source | plain `--compile` | bytecode | AOT |
|---|--:|--:|--:|--:|
| Linux: `mcp-server` start | 197 ms | 148 ms | 68 ms | 46 ms |
| Linux: `web-extractor` start | 48 ms | 33 ms | 15 ms | 15 ms |
| Linux: `mcp-server` idle | 106 MB | 67 MB | 67 MB | 37 MB |
| Linux: `mcp-server` after 620 requests | 172 MB | 139 MB | 125 MB | 66 MB |
| Linux: `ingestion-worker` after 12 documents | 122 MB | 102 MB | 95 MB | 52 MB |
| Linux: `tools/list` latency | 4.8 ms | 4.5 ms | 4.5 ms | 5.4 ms |
| Linux: `memory_search` latency | 70 ms | 71 ms | 71 ms | 71 ms |
| macOS: `mcp-server` start | 371 ms | 141 ms | 66 ms | 169 ms |
| macOS: `mcp-server` idle | 116 MB | 78 MB | 71 MB | 41 MB |

- AOT binaries are about 30% to 40% larger than plain ones on disk.
- AOT is experimental in Bun and has no JIT, so CPU-heavy JavaScript can run
  slower. CI boots all three `linux-x64` binaries for that reason.
- An AOT binary cannot load code that was not present at build time.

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
- **Broken in every compiled binary, with or without AOT.** `web_fetch` and
  `web-extractor`'s `/extract` fail with `Module not found` for
  `html-extract-cli.ts`: they start `bun` on a path that exists only inside the
  binary. `memory_query` fails because `emscripten-module.wasm` is not embedded.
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
