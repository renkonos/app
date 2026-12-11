import {
  type Container,
  type Directory,
  dag,
  type Platform,
} from "@dagger.io/dagger";
import { daggerVersion } from "./versions.js";

// A real TS enum (not a string-literal union) so Dagger exposes it as a CLI
// enum: `--arch=amd64` fails at argument-validation time rather than 404ing on a
// tarball URL halfway through the build. Note the CLI spells enums by member
// *name* — `--arch=X64`, mirroring `--name=TTS` in sidecars.yml — while the
// values below are what the URLs need; scripts/runner.sh translates.
export enum RunnerArch {
  X64 = "x64",
  Arm64 = "arm64",
}

// Pinned deliberately. A runner that self-updates its own agent mid-build is
// how CI starts failing on a Tuesday for no reason in the diff. Bump this pair
// together — the digests come from the release notes of
// github.com/actions/runner (they publish SHA-256 per asset).
const RUNNER_VERSION = "2.336.0";
const RUNNER_SHA256: Record<RunnerArch, string> = {
  [RunnerArch.X64]:
    "04cf0be1aff4c3ec3554466c39124ca250e3effd8873bb7e8d68535aa9505d5d",
  [RunnerArch.Arm64]:
    "58b758e420b87093fbd4bfddd368074960053e2f1388f01848c82624b90f27d1",
};

// The CLI only — no daemon. It talks to the host's daemon over the mounted
// socket (see iac/systemd/renkonos-runner.service). Unlike the runner agent there's
// no published per-asset digest to pin against, so this is version-pinned only.
const DOCKER_CLI_VERSION = "29.6.2";

const PLATFORM: Record<RunnerArch, Platform> = {
  [RunnerArch.X64]: "linux/amd64" as Platform,
  [RunnerArch.Arm64]: "linux/arm64" as Platform,
};

// download.docker.com's static tree keys off uname -m, not GOARCH.
const DOCKER_STATIC_ARCH: Record<RunnerArch, string> = {
  [RunnerArch.X64]: "x86_64",
  [RunnerArch.Arm64]: "aarch64",
};

// Baked read-only under /opt; the live install lives under RUNNER_ROOT, which
// is a host bind mount at the *same path* on both sides. That path parity is
// load-bearing, not cosmetic: a container-based action gets its workspace from
// the host daemon, which resolves the runner's reported paths against the host
// filesystem. Mount the work tree anywhere else and such an action sees an
// empty workspace with no error to explain it.
const DIST_DIR = "/opt/actions-runner";
const RUNNER_ROOT = "/var/lib/renkonos-runner";

// Runs as PID 1 in the container.
//
// Two non-obvious things here:
//
//  1. The live runner dir can't just *be* the baked install — the bind mount
//     would shadow it. Instead the pristine copy lives at /opt and is copied
//     over the mount on every start. `cp -a` overwrites the agent binaries (so
//     pulling a newer image actually upgrades the agent) while leaving
//     `.runner` / `.credentials` in place, which is what makes registration
//     survive restarts.
//  2. `config.sh` is only reachable when `.runner` is absent. Re-running it on
//     an already-registered runner would need a fresh registration token, and
//     GitHub's expire after an hour — so a restart three days later must not
//     depend on one being present in the environment.
const ENTRYPOINT = `#!/usr/bin/env bash
set -euo pipefail

RUNNER_DIR="${RUNNER_ROOT}/runner"

mkdir -p "\$RUNNER_DIR"
cp -a "${DIST_DIR}/." "\$RUNNER_DIR/"
cd "\$RUNNER_DIR"

if [ ! -f .runner ]; then
  if [ -z "\${RUNNER_TOKEN:-}" ]; then
    echo "runner is not registered and RUNNER_TOKEN is unset." >&2
    echo "Register it once: see docs/SELF_HOSTED_RUNNER.md" >&2
    exit 1
  fi
  ./config.sh --unattended --replace \\
    --url "\${RUNNER_URL:?RUNNER_URL is required to register}" \\
    --token "\$RUNNER_TOKEN" \\
    --name "\${RUNNER_NAME:-renkonos-build}" \\
    --labels "\${RUNNER_LABELS:-self-hosted,renkonos-build}" \\
    --work "\${RUNNER_WORKDIR:-${RUNNER_ROOT}/_work}"
fi

# Registration is a separate one-shot invocation (scripts/runner.sh register) so
# the long-running unit never needs a token in its environment.
if [ -n "\${RUNNER_CONFIG_ONLY:-}" ]; then
  echo "configured; not starting (RUNNER_CONFIG_ONLY set)"
  exit 0
fi

# exec so run.sh is PID 1 and \`docker stop\` reaches it: SIGTERM makes it
# finish the in-flight job before exiting instead of orphaning a half-built
# image. Hence the generous TimeoutStopSec on the systemd side.
exec ./run.sh
`;

/**
 * Self-hosted GitHub Actions runner image: the agent plus the docker CLI and
 * Dagger CLI, and nothing else. Deliberately *not* a general-purpose CI image —
 * it exists to run the image-build jobs (`image-build` in ci.yml, `image` in
 * sidecars.yml) on a host whose Dagger layer cache survives between runs. The
 * bun/uv jobs stay on GitHub-hosted runners, so bun and uv aren't installed.
 *
 * Requires a host docker socket at runtime; see
 * iac/systemd/renkonos-runner.service.
 */
export async function buildRunner(
  source: Directory,
  arch: RunnerArch,
): Promise<Container> {
  const dagger = await daggerVersion(source);
  const tarball = `actions-runner-linux-${arch}-${RUNNER_VERSION}.tar.gz`;

  return (
    dag
      .container({ platform: PLATFORM[arch] })
      .from("ubuntu:24.04")
      .withEnvVariable("DEBIAN_FRONTEND", "noninteractive")
      .withExec([
        "sh",
        "-c",
        "apt-get update && apt-get install -y --no-install-recommends " +
          "ca-certificates curl git jq tar unzip gzip sudo && rm -rf /var/lib/apt/lists/*",
      ])
      .withExec([
        "sh",
        "-c",
        `curl -fsSL https://download.docker.com/linux/static/stable/${DOCKER_STATIC_ARCH[arch]}/docker-${DOCKER_CLI_VERSION}.tgz` +
          " | tar -xz --strip-components=1 -C /usr/local/bin docker/docker",
      ])
      .withExec([
        "sh",
        "-c",
        `curl -fsSL https://dl.dagger.io/dagger/install.sh | BIN_DIR=/usr/local/bin DAGGER_VERSION=${dagger} sh`,
      ])
      // Verify the digest before extracting, not after: an unpacked bad tarball
      // has already written whatever it wanted to.
      .withExec([
        "sh",
        "-c",
        `set -e; mkdir -p ${DIST_DIR}; cd ${DIST_DIR}; ` +
          `curl -fsSLO https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/${tarball}; ` +
          `echo "${RUNNER_SHA256[arch]}  ${tarball}" | sha256sum -c -; ` +
          `tar -xzf ${tarball}; rm ${tarball}`,
      ])
      // The agent's own dependency installer (libicu et al. for .NET). Root-only
      // and must run before the user switch below.
      .withExec(["sh", "-c", `${DIST_DIR}/bin/installdependencies.sh`])
      // The agent refuses to run as root outright. Membership in the host's
      // docker group is *not* baked — that GID differs per host, so the unit
      // passes it via `docker run --group-add`.
      //
      // Passwordless sudo because actions assume a hosted runner has it —
      // dagger-for-github installs a CLI into a system path, and `free runner
      // disk` shells out to `sudo rm`. It concedes nothing: the mounted docker
      // socket already makes anything running here root-equivalent on the host,
      // and the container is the boundary, not this uid.
      .withExec([
        "sh",
        "-c",
        "useradd -m -u 1001 -s /bin/bash runner && " +
          "echo 'runner ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/runner && " +
          "chmod 0440 /etc/sudoers.d/runner && " +
          `mkdir -p ${RUNNER_ROOT} && chown -R runner:runner ${RUNNER_ROOT} ${DIST_DIR}`,
      ])
      .withNewFile("/usr/local/bin/runner-entrypoint.sh", ENTRYPOINT, {
        permissions: 0o755,
      })
      .withUser("runner")
      .withWorkdir("/home/runner")
      .withEntrypoint(["/usr/local/bin/runner-entrypoint.sh"])
  );
}
