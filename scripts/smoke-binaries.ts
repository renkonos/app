#!/usr/bin/env bun
/**
 * Exercise compiled binaries where they differ from source: module load,
 * restarting themselves for isolated extraction, and embedded files.
 *
 * Usage: DATABASE_URL=… bun run scripts/smoke-binaries.ts <binary dir>
 * The database must be migrated.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const TOKEN = "smoke";
const BOOT_TIMEOUT_MS = 20_000;
const dir = resolve(process.argv[2] ?? "");
const work = await mkdtemp(join(tmpdir(), "renkonos-smoke-"));

const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 400]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 45>>stream
BT /F1 12 Tf 50 350 Td (smoke lotus) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`;
const HTML = `<html><head><title>Smoke</title></head><body><article>${"<p>The smoke lotus grows in the mud of a pond, and its root holds air.</p>".repeat(20)}</article></body></html>`;

const expectText = (step: string, text: string, wanted: string): void => {
  if (!text.includes(wanted)) {
    throw new Error(`${step}: expected ${wanted}, got ${text.slice(0, 600)}`);
  }
  console.log(`ok ${step}`);
};

/** No `bun` on PATH: a binary must not need one. The apps log to stderr. */
const start = (app: string, args: string[], env: Record<string, string> = {}) =>
  Bun.spawn([join(dir, `renkonos-${app}`), ...args], {
    cwd: work,
    env: { PATH: "/usr/bin:/bin", ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    timeout: BOOT_TIMEOUT_MS,
  });

async function smokeWorker(databaseUrl: string): Promise<void> {
  const pdf = join(work, "smoke.pdf");
  await Bun.write(pdf, PDF);
  const child = start("ingestion-worker", [
    "extract-cli.ts",
    pdf,
    "application/pdf",
    "smoke.pdf",
  ]);
  expectText(
    "worker: PDF",
    await new Response(child.stdout).text(),
    "smoke lotus",
  );

  const worker = start("ingestion-worker", [], { DATABASE_URL: databaseUrl });
  await readUntil(worker.stderr, "ingestion.worker start", "worker: boot");
  worker.kill();
}

async function readUntil(
  stream: ReadableStream<Uint8Array>,
  wanted: string,
  step: string,
): Promise<void> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    text += decoder.decode(chunk, { stream: true });
    if (text.includes(wanted)) break;
  }
  expectText(step, text, wanted);
}

async function smokeWebExtractor(): Promise<void> {
  const page = Bun.serve({
    port: 0,
    fetch: () =>
      new Response(HTML, { headers: { "content-type": "text/html" } }),
  });
  const port = "4899";
  const app = start("web-extractor", [], {
    PORT: port,
    WEB_EXTRACTOR_TOKEN: TOKEN,
  });
  await readUntil(app.stderr, "web-extractor.started", "web-extractor: boot");
  const response = await fetch(`http://localhost:${port}/extract`, {
    method: "POST",
    headers: { "X-Extractor-Token": TOKEN },
    body: JSON.stringify({
      url: `http://127.0.0.1:${page.port}/`,
      options: { allowPrivateAddresses: true },
    }),
  });
  expectText("web-extractor: HTML", await response.text(), "smoke lotus");
  app.kill();
  await page.stop(true);
}

async function smokeMcpServer(databaseUrl: string): Promise<void> {
  const mcp = start("mcp-server", [], {
    DATABASE_URL: databaseUrl,
    TRANSPORT: "stdio",
  });
  const send = (message: object) => {
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    mcp.stdin.flush();
  };
  send({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "smoke", version: "1" },
    },
  });
  send({ method: "notifications/initialized" });
  send({
    id: 2,
    method: "tools/call",
    params: {
      name: "memory_query",
      arguments: { code: "return 'lotus-' + 6 * 7;" },
    },
  });
  await readUntil(mcp.stdout, "lotus-42", "mcp-server: memory_query");
  mcp.kill();
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
try {
  await smokeWorker(databaseUrl);
  await smokeWebExtractor();
  await smokeMcpServer(databaseUrl);
} finally {
  await rm(work, { recursive: true, force: true });
}
process.exit(0);
