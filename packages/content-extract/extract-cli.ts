#!/usr/bin/env bun
/**
 * Isolated extraction worker. Runs in a throwaway child process so a hostile
 * file that crashes/hangs/exploits a parser (pdf-parse, …) is contained here,
 * not in the ingestion worker. Reads a staged file, runs the registry, prints
 * one JSON line to stdout, exits. No DB, no network — the parent spawns it
 * with a minimal env.
 *
 * Usage: bun extract-cli.ts <path> <mimeType> <filename>
 */
import { isErr } from "@onrails/result";
import { extractContent } from "./registry";
import { writeStdoutJson } from "./stdout-json";

async function main(): Promise<number> {
  const [, , path, mimeType = "", filename = ""] = process.argv;
  if (!path) {
    await writeStdoutJson({
      ok: false,
      code: "extract_failed",
      message: "no path",
    });
    return 2;
  }
  const bytes = await Bun.file(path).bytes();
  const result = await extractContent({ bytes, mimeType, filename });
  if (isErr(result)) {
    await writeStdoutJson({
      ok: false,
      code: result.error.code,
      message: result.error.message,
    });
    return 0; // a structured extraction error is a clean exit, not a crash
  }
  await writeStdoutJson({
    ok: true,
    content: result.value.content,
    format: result.value.format,
  });
  return 0;
}

main().then(
  (code) => process.exit(code),
  async (cause) => {
    await writeStdoutJson({
      ok: false,
      code: "extract_failed",
      message: `extractor threw: ${String(cause)}`,
    });
    process.exit(1);
  },
);
