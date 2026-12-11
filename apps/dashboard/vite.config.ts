import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import svgr from "vite-plugin-svgr";

const allowedHosts = process.env.RENKONOS_ALLOWED_HOSTS?.split(",")
  .map((host) => host.trim())
  .filter(Boolean);

const config = defineConfig({
  ...(allowedHosts && allowedHosts.length > 0
    ? { server: { allowedHosts } }
    : {}),
  ssr: {
    // Keep workspace packages unbundled so import.meta paths and migrations dir resolve.
    // "bun" must stay external too: when a workspace package resolves through
    // tsconfig paths to its source file, the package external above is
    // bypassed and rolldown tries to bundle Bun's builtin module.
    external: [
      "bun",
      "@renkonos/core",
      "@renkonos/storage",
      "@renkonos/graph",
      "@renkonos/ingestion",
      "@renkonos/inference",
      "@renkonos/search",
      "@renkonos/agent-tools",
      "@renkonos/web",
      "@renkonos/browser",
      // Reached through @renkonos/browser's lazy `import("puppeteer-core")`.
      // Bundling a CDP client drags its vendored transports and native shims in
      // for no gain: it is only ever loaded server-side, on the first
      // browser_run call.
      "puppeteer-core",
      // Reached through @renkonos/content-extract's anydoc adapter. Its
      // platform packages ship prebuilt .node binaries, which rolldown cannot
      // parse as modules (UNLOADABLE_DEPENDENCY). content-extract itself is
      // bundled, so the bare import survives into dist/server and must resolve
      // from apps/dashboard at runtime — hence the direct dependency in this
      // app's package.json, without which every SSR request throws.
      "@firecrawl/anydoc",
    ],
  },
  build: {
    // Mermaid's lazy parser registry is ~594 kB minified (~138 kB gzip).
    // Keep warnings enabled for chunks that exceed that known optional asset.
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      external: [
        // Bun builtin — resolvable only at runtime under the bun executable.
        "bun",
        // Keep unbundled like the ssr.external entry above: quickjs-emscripten's
        // WASM loader resolves its binary via `new URL(..., import.meta.url)`
        // relative to its own file. Bundling it here hashes the loader into
        // dist/server/assets without copying the sibling .wasm binary it
        // expects next to itself, breaking memory_query at runtime.
        "@renkonos/agent-tools",
        // tsconfig paths bypass ssr.external for workspace sources, so the
        // browser driver and its puppeteer dependency must be repeated here.
        "@renkonos/browser",
        "puppeteer-core",
        // Native .node bindings — same reason as the ssr.external entry, and
        // repeated because tsconfig paths pull content-extract in as source.
        "@firecrawl/anydoc",
      ],
    },
  },
  resolve: {
    tsconfigPaths: true,
    alias: {
      "~": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  plugins: [
    svgr(),
    // consolePiping forwards browser console → server while Vite forwards
    // server → browser, so a single console.error ping-pongs forever, gaining
    // a "[Server] … [vite] (client)" prefix each lap until the log is GBs.
    devtools({ consolePiping: { enabled: false } }),
    tailwindcss(),
    tanstackStart({
      router: {
        routeFileIgnorePattern: "__tests__|\\.(spec|test)\\.[jt]sx?$",
      },
    }),
    viteReact(),
  ],
});

export default config;
