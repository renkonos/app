/**
 * Dev Postgres drift: does the running container and its data volume match
 * what `docker-compose.yml` now asks for? A major bump (pg17 -> pg18) moves
 * compose to a new image and a new volume; a plain `docker compose up` then
 * starts an empty database and leaves the real data on the old volume.
 */
import { $, err, map, ok, type Result, tryGen, trySync } from "@onrails/result";
import { z } from "zod";
import { repoRoot } from "./path";

const PGDATA_PREFIX = "renkonos-pgdata";

export type PgContainer = {
  readonly name: string;
  readonly image: string;
  readonly running: boolean;
  /** Docker name of the volume mounted as the data dir. */
  readonly volume: string;
};

export type PgFacts = {
  readonly wantedImage: string;
  /** Docker name of the volume compose mounts for Postgres. */
  readonly wantedVolume: string;
  readonly container: PgContainer | null;
  /** Every compose-project pgdata volume present, wanted one included. */
  readonly volumes: readonly string[];
};

export type PgImageState =
  | { readonly kind: "current" }
  /** The container runs an older image than compose wants. */
  | { readonly kind: "stale-container"; readonly container: PgContainer }
  /** No data on the wanted volume yet; the real data sits on `volume`. */
  | { readonly kind: "orphaned"; readonly volume: string }
  /** Upgraded; older volumes remain for rollback. */
  | { readonly kind: "leftover"; readonly volumes: readonly string[] };

/** Pure: what the facts mean. Order matters: a stale container wins. */
export const classifyPg = (facts: PgFacts): PgImageState => {
  const { container, wantedImage, wantedVolume, volumes } = facts;
  const legacy = volumes.filter((v) => v !== wantedVolume);
  if (container && container.image !== wantedImage) {
    return { kind: "stale-container", container };
  }
  const [first] = legacy;
  if (first && !volumes.includes(wantedVolume)) {
    return { kind: "orphaned", volume: first };
  }
  return legacy.length > 0
    ? { kind: "leftover", volumes: legacy }
    : { kind: "current" };
};

/** True when a plain `docker compose up postgres` would hide the real data. */
export const blocksStartup = (state: PgImageState): boolean =>
  state.kind === "stale-container" || state.kind === "orphaned";

export const describePg = (state: PgImageState, wanted: string): string => {
  switch (state.kind) {
    case "current":
      return `Postgres matches compose (${wanted})`;
    case "stale-container":
      return `Postgres runs ${state.container.image}, compose wants ${wanted}`;
    case "orphaned":
      return `Postgres data is on ${state.volume}, which ${wanted} no longer mounts`;
    case "leftover":
      return `Old Postgres volume kept: ${state.volumes.join(", ")}`;
  }
};

/** The exact next step for a state, or null when there is none. */
export const fixFor = (state: PgImageState): string | null => {
  switch (state.kind) {
    case "current":
      return null;
    case "stale-container":
    case "orphaned":
      return "just db-upgrade";
    case "leftover":
      return `docker volume rm ${state.volumes.join(" ")}  # after you verify the data`;
  }
};

const ComposeConfig = z.object({
  name: z.string(),
  services: z.object({
    postgres: z.object({
      image: z.string(),
      volumes: z.array(z.object({ source: z.string(), target: z.string() })),
    }),
  }),
  volumes: z.record(z.string(), z.object({ name: z.string() })),
});

const Mounts = z.array(
  z.object({
    Type: z.string(),
    Name: z.string().optional(),
    Destination: z.string(),
  }),
);

/** spawnSync throws when the binary is missing (no docker): keep it an Err. */
const run = (cmd: readonly string[]): Result<string, Error> =>
  trySync(() =>
    Bun.spawnSync([...cmd], { cwd: repoRoot, stderr: "pipe" }),
  ).andThen((res) =>
    res.exitCode === 0
      ? ok(res.stdout.toString())
      : err(new Error(`${cmd.join(" ")}: ${res.stderr.toString().trim()}`)),
  );

const parse = <T>(schema: z.ZodType<T>, text: string): Result<T, Error> => {
  const parsed = schema.safeParse(JSON.parse(text));
  return parsed.success
    ? ok(parsed.data)
    : err(new Error(parsed.error.message));
};

const isDataMount = (target: string): boolean =>
  target.startsWith("/var/lib/postgresql");

const probeContainer = (project: string): Result<PgContainer | null, Error> =>
  tryGen(() => {
    const id = $(
      run([
        "docker",
        "ps",
        "-aq",
        "--filter",
        `label=com.docker.compose.project=${project}`,
        "--filter",
        "label=com.docker.compose.service=postgres",
      ]),
    )
      .trim()
      .split("\n")[0];
    if (!id) return ok(null);
    const fmt =
      "{{.Name}}\t{{.Config.Image}}\t{{.State.Running}}\t{{json .Mounts}}";
    const [name = "", image = "", running = "", mounts = "[]"] = $(
      run(["docker", "inspect", id, "--format", fmt]),
    )
      .trim()
      .split("\t");
    const data = $(parse(Mounts, mounts)).find(
      (m) => m.Type === "volume" && isDataMount(m.Destination),
    );
    return ok({
      name: name.replace(/^\//, ""),
      image,
      running: running === "true",
      volume: data?.Name ?? "",
    });
  });

const probeVolumes = (project: string): Result<string[], Error> =>
  map(
    run([
      "docker",
      "volume",
      "ls",
      "--filter",
      `label=com.docker.compose.project=${project}`,
      "--format",
      '{{.Name}}\t{{.Label "com.docker.compose.volume"}}',
    ]),
    (out) =>
      out
        .split("\n")
        .map((line) => line.split("\t"))
        .filter(([, key]) => key?.startsWith(PGDATA_PREFIX))
        .map(([name]) => name ?? ""),
  );

/** Facts from the docker CLI; errs when docker or compose is unusable. */
export const probePg = (): Result<PgFacts, Error> =>
  tryGen(() => {
    const config = $(
      parse(
        ComposeConfig,
        $(run(["docker", "compose", "config", "--format", "json"])),
      ),
    );
    const { image, volumes } = config.services.postgres;
    const source = volumes.find((v) => isDataMount(v.target))?.source ?? "";
    const wantedVolume = config.volumes[source]?.name ?? "";
    return ok({
      wantedImage: image,
      wantedVolume,
      container: $(probeContainer(config.name)),
      volumes: $(probeVolumes(config.name)),
    });
  });
