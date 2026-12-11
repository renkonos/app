import { describe, expect, test } from "bun:test";
import {
  awaitSpawnedChild,
  planIsolatedBunSpawn,
  readIsolatedMemoryMb,
} from "./spawn-isolated";

describe("awaitSpawnedChild", () => {
  test("drains stdout larger than the pipe buffer before exit", async () => {
    const proc = Bun.spawn(
      ["bun", "-e", "process.stdout.write('x'.repeat(200_000));"],
      { stdout: "pipe", stderr: "pipe" },
    );
    const result = await awaitSpawnedChild(proc, 10_000);
    expect(result.timedOut).toBe(false);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.length).toBe(200_000);
  });
});

describe("planIsolatedBunSpawn", () => {
  test("defaults to plain bun when no memory cap is configured", async () => {
    delete process.env.RENKONOS_ISOLATED_MEMORY_MB;
    const plan = await planIsolatedBunSpawn(["cli.ts", "a", "b"], undefined);
    expect(plan.argv.slice(0, 2)).toEqual(["bun", "cli.ts"]);
  });

  test("readIsolatedMemoryMb parses RENKONOS_ISOLATED_MEMORY_MB", () => {
    process.env.RENKONOS_ISOLATED_MEMORY_MB = "512";
    expect(readIsolatedMemoryMb()).toBe(512);
    delete process.env.RENKONOS_ISOLATED_MEMORY_MB;
  });
});
