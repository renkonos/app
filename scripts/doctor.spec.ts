import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { match } from "@onrails/result";
import { $ } from "bun";
import { SettingsSchema } from "../packages/core/settings/settings";
import {
  type CheckReport,
  classifyPgError,
  type DockerProbe,
  diagnoseCompose,
  diagnoseDocker,
  diagnosePostgres,
  findMissingDependencies,
  isPlaceholderApiKey,
  ollamaStartFix,
  type PostgresProbe,
  pendingMigrations,
  resolveOllamaNeeds,
  rotateApiKeyCommand,
  uniqueSteps,
} from "./doctor";

const dockerDown: DockerProbe = {
  platform: "darwin",
  cliInstalled: true,
  up: false,
  stderr: "Cannot connect to the Docker daemon",
  colima: "missing",
  desktopInstalled: false,
  composeVersion: "2.40.0",
};

type Diagnosis = ReturnType<typeof diagnoseDocker>;
const okOf = (result: Diagnosis) =>
  match(
    result,
    (v) => v,
    () => undefined,
  );
const errOf = (result: Diagnosis) =>
  match(
    result,
    () => undefined,
    (e) => e,
  );
const failureOf = errOf;

describe("diagnoseDocker", () => {
  test("up: reports engine version and context", () => {
    const result = diagnoseDocker({
      ...dockerDown,
      up: true,
      serverVersion: "29.5.2",
      context: "colima",
    });
    expect(okOf(result)?.message).toBe("29.5.2 (colima)");
  });

  test.each([
    [{ colima: "stopped" as const }, ["colima start"]],
    [
      { colima: "running" as const, context: "desktop-linux" },
      ["docker context use colima"],
    ],
    [{ colima: "running" as const, context: "colima" }, ["colima restart"]],
    [{ desktopInstalled: true }, ["open -a Docker"]],
    [{}, ["brew install colima docker docker-compose", "colima start"]],
  ])("macOS %o → %o", (overrides, fix) => {
    expect(
      failureOf(diagnoseDocker({ ...dockerDown, ...overrides }))?.fix,
    ).toEqual(fix);
  });

  test("macOS never suggests the Linux docker group", () => {
    const failure = failureOf(
      diagnoseDocker({ ...dockerDown, colima: "stopped" }),
    );
    expect(JSON.stringify(failure)).not.toContain("usermod");
  });

  test.each([
    [
      "permission denied while trying to connect",
      "sudo usermod -aG docker $USER",
    ],
    ["Cannot connect to the Docker daemon", "sudo systemctl start docker"],
  ])("linux stderr %p → %p", (stderr, firstStep) => {
    const failure = failureOf(
      diagnoseDocker({ ...dockerDown, platform: "linux", stderr }),
    );
    expect(failure?.fix?.[0]).toBe(firstStep);
  });
});

describe("diagnoseCompose", () => {
  test("skips (not fails) when there is no docker CLI", () => {
    const result = diagnoseCompose({
      ...dockerDown,
      cliInstalled: false,
      composeVersion: undefined,
    });
    expect(okOf(result)?.status).toBe("skip");
  });

  test("fails with a platform install command when the plugin is missing", () => {
    const result = diagnoseCompose({
      ...dockerDown,
      composeVersion: undefined,
    });
    expect(errOf(result)?.fix).toEqual(["brew install docker-compose"]);
  });
});

describe("classifyPgError", () => {
  test.each([
    ["Failed to connect", "refused"],
    ["connect ECONNREFUSED 127.0.0.1:5433", "refused"],
    ['password authentication failed for user "postgres"', "auth"],
    ['database "renkonos" does not exist', "missing-database"],
    ["Connection timed out", "timeout"],
    ["something else entirely", "other"],
  ] as const)("%p → %p", (message, kind) => {
    expect(classifyPgError(message)).toBe(kind);
  });
});

const pgDown: PostgresProbe = {
  target: "localhost:5433/postgres",
  host: "localhost",
  error: "Failed to connect",
  dockerUp: true,
  prodCheckout: false,
  envFile: ".env",
};

describe("diagnosePostgres", () => {
  test("queryable passes with the target as its message", () => {
    expect(
      okOf(diagnosePostgres({ ...pgDown, error: undefined }))?.message,
    ).toBe("localhost:5433/postgres");
  });

  test("refused on dev names Docker as the blocker when it is down", () => {
    const result = diagnosePostgres({ ...pgDown, dockerUp: false });
    expect(errOf(result)?.message).toContain("blocked by Docker Engine");
    expect(errOf(result)?.fix).toEqual(["just dev-up"]);
  });

  test("refused on prod targets the prod compose service", () => {
    const result = diagnosePostgres({ ...pgDown, prodCheckout: true });
    expect(errOf(result)?.fix?.[0]).toContain("up -d postgres");
  });

  test("refused on a remote host does not suggest starting a local stack", () => {
    const result = diagnosePostgres({ ...pgDown, host: "db.internal" });
    expect(errOf(result)?.fix).toBeUndefined();
  });

  test("auth failure points at the env file", () => {
    const result = diagnosePostgres({
      ...pgDown,
      error: "password authentication failed",
    });
    expect(errOf(result)?.fix).toEqual(["Fix DATABASE_URL in .env"]);
  });
});

describe("ollamaStartFix", () => {
  test.each([
    ["darwin", true, true, ["open -a Ollama"]],
    ["darwin", true, false, ["brew services start ollama"]],
    [
      "darwin",
      false,
      false,
      ["brew install ollama", "brew services start ollama"],
    ],
    ["linux", true, false, ["sudo systemctl start ollama"]],
  ] as const)("%s installed=%p app=%p", (platform, installed, app, fix) => {
    expect(ollamaStartFix(platform, installed, app)).toEqual(fix);
  });
});

describe("uniqueSteps", () => {
  test("keeps check order and drops repeats", () => {
    const report = (fix: readonly string[]): CheckReport => ({
      name: "x",
      ok: false,
      status: "fail",
      message: "",
      fix,
    });
    expect(
      uniqueSteps([
        report(["colima start"]),
        report(["colima start", "just dev-up"]),
      ]),
    ).toEqual(["colima start", "just dev-up"]);
  });
});

describe("rotateApiKeyCommand", () => {
  test("replaces the key in place and leaves no backup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "doctor-"));
    const envFile = join(dir, ".env");
    await Bun.write(envFile, "A=1\nRENKONOS_API_KEY=change-me\nB=2\n");

    await $`sh -c ${rotateApiKeyCommand(envFile)}`.quiet();

    const lines = (await Bun.file(envFile).text()).split("\n");
    expect(lines[0]).toBe("A=1");
    expect(lines[1]).toMatch(/^RENKONOS_API_KEY=[0-9a-f]{64}$/);
    expect(lines[2]).toBe("B=2");
    expect(await Bun.file(`${envFile}.bak`).exists()).toBe(false);
  });
});

describe("resolveOllamaNeeds", () => {
  const settingsWith = (inference: Record<string, unknown>) =>
    SettingsSchema.parse({ inference });

  test("an OpenRouter-only setup needs no Ollama", () => {
    expect(
      resolveOllamaNeeds(settingsWith({ provider: "openrouter" })),
    ).toBeNull();
  });

  test("hybrid needs only the embedding model, tagged", () => {
    const needs = resolveOllamaNeeds(
      settingsWith({
        provider: "openrouter",
        embeddingProvider: "ollama",
        ollama: { host: "http://gpu:11434", embeddingModel: "bge-m3" },
      }),
    );
    expect(needs).toEqual({
      host: "http://gpu:11434",
      models: ["bge-m3:latest"],
    });
  });

  test("unloadable settings fall back to local bge-m3", () => {
    expect(resolveOllamaNeeds(null)?.models).toEqual(["bge-m3:latest"]);
  });
});

describe("pendingMigrations", () => {
  const journal = {
    entries: [
      { tag: "0000_a", when: 1 },
      { tag: "0001_b", when: 2 },
    ],
  };

  test("lists entries newer than the last applied", () => {
    expect(pendingMigrations(journal, 1)).toEqual(["0001_b"]);
    expect(pendingMigrations(journal, 2)).toEqual([]);
  });

  test("an empty database has every migration pending", () => {
    expect(pendingMigrations(journal, null)).toEqual(["0000_a", "0001_b"]);
  });
});

describe("findMissingDependencies", () => {
  test("reports a declared dep linked in neither node_modules", async () => {
    const root = mkdtempSync(join(tmpdir(), "doctor-deps-"));
    await Bun.write(
      join(root, "package.json"),
      JSON.stringify({ name: "root", devDependencies: { hoisted: "1" } }),
    );
    await Bun.write(
      join(root, "apps/web/package.json"),
      JSON.stringify({ name: "web", dependencies: { local: "1", gone: "1" } }),
    );
    await Bun.write(join(root, "node_modules/hoisted/package.json"), "{}");
    await Bun.write(
      join(root, "apps/web/node_modules/local/package.json"),
      "{}",
    );

    expect(await findMissingDependencies(root)).toEqual(["gone (web)"]);
  });
});

describe("isPlaceholderApiKey", () => {
  test.each([
    ["change-me", true],
    ["change-me-api-key", true],
    ["your-api-key-here-min-32-chars", true],
    ["3f9c2a7e1b", false],
  ])("%s → %p", (key, expected) => {
    expect(isPlaceholderApiKey(key)).toBe(expected);
  });
});
