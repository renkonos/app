/**
 * Dev Postgres major-version upgrade, plus the guard `just dev-up` runs.
 *
 *   bun run scripts/pg-upgrade.ts guard    # exit 1 if `compose up` would hide data
 *   bun run scripts/pg-upgrade.ts upgrade  # dump old -> start new -> restore -> migrate
 *
 * The dump lands in $RENKONOS_HOME/backups/ (default ~/.renkonos) and the old volume is never touched,
 * so both stay available for rollback.
 */
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  $,
  err,
  match as foldResult,
  isOk,
  ok,
  type Result,
  tryGen,
} from "@onrails/result";
import { renkonosHome, repoRoot } from "./lib/path";
import {
  blocksStartup,
  classifyPg,
  describePg,
  fixFor,
  type PgContainer,
  type PgFacts,
  type PgImageState,
  probePg,
} from "./lib/pg-image";

const BACKUPS = join(renkonosHome(), "backups");
const LEGACY_CONTAINER = "renkonos-pg-legacy";
const isMac = process.platform === "darwin";

type Spawned = {
  readonly stdin?: ReturnType<typeof Bun.file>;
  readonly stdout?: ReturnType<typeof Bun.file>;
};

const run = (
  cmd: readonly string[],
  io: Spawned = {},
): Result<string, Error> => {
  const res = Bun.spawnSync([...cmd], {
    cwd: repoRoot,
    stdin: io.stdin ?? "ignore",
    stdout: io.stdout ?? "pipe",
    stderr: "pipe",
  });
  return res.exitCode === 0
    ? ok(res.stdout?.toString() ?? "")
    : err(
        new Error(`${cmd.join(" ")} failed:\n${res.stderr.toString().trim()}`),
      );
};

const step = (message: string): void => console.log(`pg-upgrade: ${message}`);

const waitReady = (container: string): Result<void, Error> => {
  for (let i = 0; i < 60; i++) {
    if (
      isOk(run(["docker", "exec", container, "pg_isready", "-U", "postgres"]))
    ) {
      return ok(undefined);
    }
    Bun.sleepSync(1000);
  }
  return err(new Error(`${container} did not become ready in 60s`));
};

const dumpFrom = (container: string, file: string): Result<void, Error> =>
  tryGen(() => {
    $(waitReady(container));
    $(
      run(
        [
          "docker",
          "exec",
          container,
          "pg_dump",
          "-U",
          "postgres",
          "-Fc",
          "postgres",
        ],
        {
          stdout: Bun.file(file),
        },
      ),
    );
    return statSync(file).size > 0
      ? ok(undefined)
      : err(new Error(`empty dump at ${file}`));
  });

const dumpStale = (c: PgContainer, file: string): Result<void, Error> =>
  tryGen(() => {
    if (!c.running) $(run(["docker", "start", c.name]));
    return dumpFrom(c.name, file);
  });

/**
 * No container left (e.g. after `just stack-down`): boot the old major on the
 * old volume in a throwaway container. shortcut: assumes the pg<=17 layout
 * (PGDATA at the volume root); extend when pg18 data needs a later upgrade.
 */
const dumpOrphan = (
  volume: string,
  wantedImage: string,
  file: string,
): Result<void, Error> =>
  tryGen(() => {
    const version = $(
      run([
        "docker",
        "run",
        "--rm",
        "-v",
        `${volume}:/v`,
        "--entrypoint",
        "cat",
        wantedImage,
        "/v/PG_VERSION",
      ]),
    ).trim();
    const image = wantedImage.replace(/:[^:]*$/, `:pg${version}`);
    step(`booting ${image} on ${volume} to dump it`);
    $(
      run([
        "docker",
        "run",
        "-d",
        "--rm",
        "--name",
        LEGACY_CONTAINER,
        "-v",
        `${volume}:/var/lib/postgresql/data`,
        "-e",
        "POSTGRES_PASSWORD=unused",
        image,
      ]),
    );
    const dumped = dumpFrom(LEGACY_CONTAINER, file);
    run(["docker", "stop", LEGACY_CONTAINER]);
    return dumped;
  });

/** launchd services hold connections; stop them for a clean cut-off. */
const services = (action: "stop" | "start"): Result<string, Error> =>
  isMac ? run(["bun", "run", "scripts/service.ts", action]) : ok("");

const restore = (file: string): Result<string, Error> =>
  tryGen(() => {
    $(run(["docker", "compose", "rm", "-sf", "postgres"]));
    step("starting the new Postgres");
    $(
      run([
        "docker",
        "compose",
        "up",
        "-d",
        "--wait",
        "--quiet-pull",
        "postgres",
      ]),
    );
    step("restoring");
    $(
      run(
        [
          "docker",
          "compose",
          "exec",
          "-T",
          "postgres",
          "pg_restore",
          "-U",
          "postgres",
          "-d",
          "postgres",
          "--no-owner",
        ],
        { stdin: Bun.file(file) },
      ),
    );
    $(run(["bun", "run", "packages/storage/scripts/migrate.ts"]));
    return run([
      "docker",
      "compose",
      "exec",
      "-T",
      "postgres",
      "psql",
      "-U",
      "postgres",
      "-tAc",
      "show server_version",
    ]);
  });

const dump = (
  state: PgImageState,
  facts: PgFacts,
  file: string,
): Result<void, Error> =>
  state.kind === "stale-container"
    ? dumpStale(state.container, file)
    : state.kind === "orphaned"
      ? dumpOrphan(state.volume, facts.wantedImage, file)
      : err(new Error(`nothing to dump for state ${state.kind}`));

const oldVolume = (state: PgImageState): string =>
  state.kind === "stale-container"
    ? state.container.volume
    : state.kind === "orphaned"
      ? state.volume
      : "";

const upgrade = (facts: PgFacts): Result<void, Error> =>
  tryGen(() => {
    const state = classifyPg(facts);
    if (!blocksStartup(state)) {
      step(describePg(state, facts.wantedImage));
      const fix = fixFor(state);
      if (fix) step(`optional: ${fix}`);
      return ok(undefined);
    }
    step(describePg(state, facts.wantedImage));
    mkdirSync(BACKUPS, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    const file = join(BACKUPS, `pg-${stamp}.dump`);

    $(services("stop"));
    step(`dumping to ${file}`);
    $(dump(state, facts, file));
    const version = $(restore(file)).trim();
    $(services("start"));
    step(`done: Postgres ${version}. Dump kept at ${file}`);
    step(`after you verify the data: docker volume rm ${oldVolume(state)}`);
    return ok(undefined);
  });

const guard = (facts: PgFacts): number => {
  const state = classifyPg(facts);
  if (state.kind === "current") return 0;
  const line = `${describePg(state, facts.wantedImage)}\n  fix: ${fixFor(state)}`;
  if (!blocksStartup(state)) {
    console.log(`note: ${line}`);
    return 0;
  }
  console.error(
    `refusing to start Postgres: ${line}\n  (a plain start would open an empty database and hide your data)`,
  );
  return 1;
};

const fail = (error: Error): number => {
  console.error(`pg-upgrade: ${error.message}`);
  if (isMac)
    console.error(
      "pg-upgrade: services may be stopped; run `bun run service:start` once fixed",
    );
  return 1;
};

const usage = (): number => {
  console.error("usage: bun run scripts/pg-upgrade.ts <guard|upgrade>");
  return 2;
};

const main = (command: string | undefined): number =>
  foldResult(
    probePg(),
    (facts) =>
      command === "guard"
        ? guard(facts)
        : command === "upgrade"
          ? foldResult(upgrade(facts), () => 0, fail)
          : usage(),
    (error) => {
      // Docker down: `compose up` fails on its own with a clearer message.
      console.warn(`pg-upgrade: cannot inspect Postgres (${error.message})`);
      return command === "guard" ? 0 : 1;
    },
  );

if (import.meta.main) process.exitCode = main(process.argv[2]);
