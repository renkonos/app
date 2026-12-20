import {
  argument,
  type Container,
  type Directory,
  dag,
  func,
  object,
  type Secret,
} from "@dagger.io/dagger";
import { buildRunner, RunnerArch } from "./runner.js";
import { buildSidecar, SidecarName } from "./sidecars.js";
import { bunVersion } from "./versions.js";
import {
  assertWorkspaceManifestsComplete,
  workspaceManifests,
} from "./workspaces.js";

export { RunnerArch, SidecarName };

// Keep the build context (and Tilt's custom_build
// `deps` watch) free of node_modules / build output / the Python sidecars'
// multi-gigabyte .venvs, which is what was wedging the Docker daemon before
// this migration.
const SOURCE_IGNORE = [
  "node_modules",
  "**/node_modules",
  ".git",
  ".claude",
  "dist",
  "**/dist",
  "out",
  "coverage",
  // Cargo output. `.gitignore` hides `target/`, so a checkout carrying it looks
  // clean while uploading it: four of these dirs added 853M to a locally built
  // prod image, and `scripts/prod-deploy.sh` builds with `--source=.`. CI never
  // saw it, building from a fresh clone.
  "**/target",
  "*.tsbuildinfo",
  ".env",
  ".env.local",
  "*.log",
  ".tilt",
  ".DS_Store",
  "dagger/sdk",
  "services/.venv",
  "**/.venv",
  "**/.mypy_cache",
  "**/.ruff_cache",
];

/**
 * Packages removed from the production image's module store: compilers and
 * bundlers, all of them build-time only. Every one ships a prebuilt binary
 * (esbuild and tsc are Go and native builds), which is why they dominate the
 * image's vulnerability report while being unreachable at runtime.
 *
 * Written as store-directory globs rather than package names: bun flattens a
 * scope into the directory name with `+`, so the platform binaries live at
 * `@esbuild+linux-x64@0.18.20` and a `@esbuild/...` pattern silently matches
 * nothing — which is exactly how the first attempt at this left all three
 * esbuild binaries in place while reporting success.
 */
const BUILD_ONLY_STORE_GLOBS = [
  "esbuild@*",
  "@esbuild+*",
  "@esbuild-kit+*",
  "drizzle-kit@*",
  "vite@*",
  "tsx@*",
  "typescript@*",
  "@typescript+*",
];

// Baked into the prod image for the dashboard's Settings → Sidecars Docker
// controls (docker-compose.prod*.yml). Version-pinned only, like the runner
// image's docker CLI download (dagger/src/runner.ts) — no per-asset digest
// published for either.
const DOCKER_CLI_VERSION = "29.10.2";
const DOCKER_COMPOSE_VERSION = "5.8.1";

@object()
export class Renkonos {
  private async bunDeps(source: Directory): Promise<Container> {
    await assertWorkspaceManifestsComplete(source);
    const version = await bunVersion(source);
    return dag
      .container()
      .from(`oven/bun:${version}`)
      .withExec([
        "sh",
        "-c",
        "apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*",
      ])
      .withWorkdir("/app")
      .withDirectory("/app", workspaceManifests(source))
      .withExec(["bun", "install", "--frozen-lockfile"]);
  }

  /** Docker CLI + Compose plugin as bare files — curl/apt stay out of the runtime image. */
  private dockerCliTools(): Container {
    return dag
      .container()
      .from("debian:bookworm-slim")
      .withExec([
        "sh",
        "-c",
        "apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*",
      ])
      .withExec([
        "sh",
        "-c",
        // uname -m matches both download.docker.com's and docker/compose's arch naming directly.
        'arch="$(uname -m)"; ' +
          "mkdir -p /out/bin /out/cli-plugins && " +
          `curl -fsSL "https://download.docker.com/linux/static/stable/$arch/docker-${DOCKER_CLI_VERSION}.tgz" | tar -xz --strip-components=1 -C /out/bin docker/docker && ` +
          `curl -fsSL -o /out/cli-plugins/docker-compose "https://github.com/docker/compose/releases/download/v${DOCKER_COMPOSE_VERSION}/docker-compose-linux-$arch" && ` +
          "chmod +x /out/bin/docker /out/cli-plugins/docker-compose",
      ]);
  }

  /** Dev image: devDependencies installed, full source — replaces `Dockerfile`. */
  @func()
  async devImage(
    @argument({ defaultPath: ".", ignore: SOURCE_IGNORE }) source: Directory,
  ): Promise<Container> {
    const deps = await this.bunDeps(source)
    return deps.withDirectory("/app", source)
  }

  /** Production image: 3-stage build — replaces `Dockerfile.prod`. */
  @func()
  async prodImage(
    @argument({ defaultPath: ".", ignore: SOURCE_IGNORE }) source: Directory,
    gitSha: string = "unknown",
  ): Promise<Container> {
    const deps = await this.bunDeps(source);

    const builder = deps
      .withDirectory("/app", source)
      .withExec(["bun", "install", "--frozen-lockfile"])
      .withExec(["bun", "run", "--filter", "@renkonos/dashboard", "build"]);

    // Drop build-only toolchain from the tree that ships. Three prebuilt
    // esbuild Go binaries accounted for 106 of the image's 145 Trivy
    // findings and every CRITICAL — Trivy attributes the whole Go stdlib CVE
    // list to each one — for code that cannot run in production: the
    // dashboard is already built, and nothing at runtime compiles anything.
    //
    // Two passes, because they cut different things and neither subsumes the
    // other.
    //
    // `bun prune --production` (Bun 1.4) unlinks every workspace member's
    // devDependencies -- drizzle-kit in @renkonos/storage, vite and typescript
    // in the dashboard -- which no install flag expresses: `bun install
    // --production` and `--omit=dev` skip only the *root* package's
    // devDependencies, and neither prunes an existing tree. What it does not
    // do is empty `node_modules/.bun`: it drops the links into the store and
    // leaves the store directories themselves in place.
    //
    // Trivy scans the filesystem, so the store is where the findings live --
    // hence the second pass over the store globs directly. Deleting a store
    // directory that prune has already unlinked is what makes the esbuild
    // binaries actually leave the image rather than merely go unreferenced.
    const runtime = builder
      .withExec(["bun", "prune", "--production"])
      .withExec([
        "sh",
        "-c",
        `find /app/node_modules/.bun -maxdepth 1 -type d \\( ${BUILD_ONLY_STORE_GLOBS.map(
          (g) => `-name '${g}'`,
        ).join(" -o ")} \\) -exec rm -rf {} +`,
      ]);

    const dockerTools = this.dockerCliTools();
    const version = await bunVersion(source);
    return dag
      .container()
      .from(`oven/bun:${version}-slim`)
      // `upgrade` on the runtime stage only: the base tag is pinned to a Bun
      // version, so its Debian packages age between Bun releases. libcap2 sat
      // at 1:2.75-10+b8 against a published 1:2.75-10+deb13u1 fix for exactly
      // that reason.
      // ffmpeg transcodes podcast episodes to MP3 (packages/podcast/transcode.ts)
      // — pulls in its codec shared-lib chain, ~50-80MB on top of the rest.
      .withExec([
        "sh",
        "-c",
        "apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends git ca-certificates dumb-init ffmpeg && rm -rf /var/lib/apt/lists/*",
      ])
      .withWorkdir("/app")
      .withEnvVariable("NODE_ENV", "production")
      .withEnvVariable("GIT_SHA", gitSha)
      .withDirectory(
        "/app/node_modules",
        runtime.directory("/app/node_modules"),
      )
      .withFile("/app/package.json", runtime.file("/app/package.json"))
      .withFile("/app/bun.lock", runtime.file("/app/bun.lock"))
      .withDirectory("/app/apps", runtime.directory("/app/apps"))
      .withDirectory("/app/packages", runtime.directory("/app/packages"))
      // Read by the dashboard's Settings → Sidecars Docker controls (baked in,
      // not bind-mounted, so it always matches this build's commit).
      .withFile("/app/iac/docker-compose.prod.yml", source.file("iac/docker-compose.prod.yml"))
      .withFile("/app/iac/docker-compose.prod-gpu.yml", source.file("iac/docker-compose.prod-gpu.yml"))
      .withFile("/usr/local/bin/docker", dockerTools.file("/out/bin/docker"), {
        permissions: 0o755,
      })
      .withFile(
        "/usr/local/lib/docker/cli-plugins/docker-compose",
        dockerTools.file("/out/cli-plugins/docker-compose"),
        { permissions: 0o755 },
      )
      .withEntrypoint(["dumb-init", "--"]);
  }

  /**
   * One of the 4 Python sidecar images (tts/stt/resolution/extraction).
   * `hfToken` only matters for tts-sidecar (gated pocket-tts model) — passing
   * it for any other sidecar is simply ignored.
   */
  @func()
  sidecarImage(
    @argument({ defaultPath: ".", ignore: SOURCE_IGNORE }) source: Directory,
    name: SidecarName,
    hfToken?: Secret,
  ): Container {
    return buildSidecar(source.directory("services"), name, hfToken);
  }

  /**
   * Self-hosted GitHub Actions runner image for the image-build jobs. Not part
   * of the deployed stack — see docs/SELF_HOSTED_RUNNER.md for how it's
   * registered and run.
   */
  @func()
  runnerImage(
    @argument({ defaultPath: ".", ignore: SOURCE_IGNORE }) source: Directory,
    arch?: RunnerArch,
  ): Promise<Container> {
    // Optional rather than a defaulted enum parameter: Dagger's introspection
    // of a default enum member isn't exercised anywhere else in this module, and
    // the CLI spells enums by member name (`--arch=X64`, mirroring
    // `--name=TTS`), so the mapping is easy to get subtly wrong.
    return buildRunner(source, arch ?? RunnerArch.X64);
  }
}
