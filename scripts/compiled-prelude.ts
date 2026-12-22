/**
 * First import of every compiled binary (added by `build-binaries.ts`).
 *
 * Isolated extraction restarts the binary with a CLI path as its first
 * argument (`planIsolatedBunSpawn`). The app entry waits for this module, so
 * the CLI runs and exits before the service can start.
 */
import { applyCompiledDomShim } from "../packages/content-extract/compiled-dom-shim";

applyCompiledDomShim();

const runCli = {
  "extract-cli.ts": () => import("../packages/content-extract/extract-cli"),
  "html-extract-cli.ts": () => import("../packages/web/html-extract-cli"),
}[process.argv[2]?.split("/").at(-1) ?? ""];

if (runCli) {
  // The CLIs read their arguments from index 2, as under `bun <cli> …`.
  process.argv = process.argv.toSpliced(2, 1);
  await runCli();
  await new Promise(() => {}); // the CLI ends the process
}
