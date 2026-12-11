import { describe, expect, test } from "bun:test";

describe("writeStdoutJson", () => {
  test("writes JSON payloads larger than the stdout pipe buffer", async () => {
    const proc = Bun.spawn(
      [
        "bun",
        "-e",
        `import { writeStdoutJson } from ${JSON.stringify(new URL("./stdout-json.ts", import.meta.url).pathname)}; await writeStdoutJson({ ok: true, content: "x".repeat(320_000), format: "plaintext" });`,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);
    const parsed = JSON.parse(stdout) as { ok: boolean; content: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.content.length).toBe(320_000);
  });
});
