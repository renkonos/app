import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isErr, isOk } from "@onrails/result";
import { extractContentIsolated } from "./isolated";

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "renkonos-isolated-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

// Each test starts a Bun child, so its cost is process startup. bun:test's 5s
// default is too short when parallel test workers saturate the cores, hence
// the explicit timeouts.
describe("extractContentIsolated", () => {
  test("extracts a staged text file in a child process", async () => {
    const path = join(dir, "note.txt");
    await writeFile(path, "# Heading\n\nbody text");
    const res = await extractContentIsolated({
      uploadPath: path,
      mimeType: "text/plain",
      filename: "note.txt",
    });
    expect(isOk(res)).toBe(true);
    if (isOk(res)) expect(res.value.content).toContain("body text");
  }, 30_000);

  test("returns unsupported_format for non-text binary, not a worker crash", async () => {
    const path = join(dir, "blob.bin");
    await writeFile(path, Buffer.from([0x00, 0xff, 0xfe, 0x00, 0x01]));
    const res = await extractContentIsolated({
      uploadPath: path,
      mimeType: "application/octet-stream",
      filename: "blob.bin",
    });
    expect(isErr(res)).toBe(true);
    if (isErr(res)) expect(res.error.code).toBe("unsupported_format");
  }, 30_000);

  test("missing file surfaces as an error, not a throw", async () => {
    const res = await extractContentIsolated({
      uploadPath: join(dir, "nope.txt"),
      mimeType: "",
      filename: "nope.txt",
    });
    expect(isErr(res)).toBe(true);
  }, 30_000);

  test("a too-short timeout is reported, not swallowed", async () => {
    const path = join(dir, "slow.txt");
    await writeFile(path, "anything");
    // 1ms can't even spawn bun → killed/failed, never resolves ok.
    const res = await extractContentIsolated(
      { uploadPath: path, mimeType: "text/plain", filename: "slow.txt" },
      { timeoutMs: 1 },
    );
    expect(isErr(res)).toBe(true);
  }, 30_000);

  test("large extracted output does not deadlock stdout pipes", async () => {
    const path = join(dir, "big.txt");
    await writeFile(path, `${"paragraph text. ".repeat(20_000)}\n`);
    const res = await extractContentIsolated({
      uploadPath: path,
      mimeType: "text/plain",
      filename: "big.txt",
    });
    expect(isOk(res)).toBe(true);
    if (isOk(res)) {
      expect(res.value.content.length).toBeGreaterThan(200_000);
    }
  }, 30_000);
});
