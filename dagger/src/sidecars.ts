import {
  type Container,
  type Directory,
  dag,
  type Secret,
} from "@dagger.io/dagger";

// A real TS enum (not a string-literal union) so Dagger's introspection
// exposes it as a CLI enum: `--name=not-a-real-sidecar` fails at
// argument-validation time, before any build step runs.
export enum SidecarName {
  Tts = "tts-sidecar",
  Stt = "stt-sidecar",
  Resolution = "resolution-sidecar",
  Extraction = "extraction-sidecar",
}

interface BaseSidecarConfig {
  /** Extra env vars set on the runtime stage only. */
  runtimeEnv?: Record<string, string>;
}

interface MinimalSidecarConfig extends BaseSidecarConfig {
  kind: "minimal";
}

interface GatedModelSidecarConfig extends BaseSidecarConfig {
  kind: "gated-model";
  /** python -c script baking the model; "$VAR" placeholders substituted from buildArgs. */
  bakeScript: string;
  buildArgs: Record<string, string>;
}

interface CompiledModelSidecarConfig extends BaseSidecarConfig {
  kind: "compiled-model";
  extraBuilderAptPackages: string[];
  extraRuntimeAptPackages: string[];
  bakeScript: string;
  buildArgs: Record<string, string>;
}

type SidecarConfig =
  | MinimalSidecarConfig
  | GatedModelSidecarConfig
  | CompiledModelSidecarConfig;

// Keyed by SidecarName so an invalid HF_TOKEN/gated-model wiring on e.g.
// resolution-sidecar (which has no gated model) is a compile error, not a
// silently-ignored build arg the way the old Dockerfiles' ARG HF_TOKEN was.
const SIDECAR_CONFIG: Record<SidecarName, SidecarConfig> = {
  "resolution-sidecar": { kind: "minimal" },
  "extraction-sidecar": {
    kind: "minimal",
    runtimeEnv: { HF_HOME: "/data" },
  },
  "tts-sidecar": {
    kind: "gated-model",
    runtimeEnv: { HF_HOME: "/data" },
    buildArgs: { TTS_VOICE: "alba" },
    bakeScript:
      "from pocket_tts import TTSModel; " +
      "m = TTSModel.load_model(); " +
      "m.get_state_for_audio_prompt('$TTS_VOICE')",
  },
  "stt-sidecar": {
    kind: "compiled-model",
    extraBuilderAptPackages: ["cmake"],
    extraRuntimeAptPackages: ["ffmpeg"],
    runtimeEnv: { STT_MODELS_DIR: "/opt/whisper-models" },
    buildArgs: { STT_MODEL: "base.en" },
    bakeScript:
      "from pywhispercpp.model import Model; " +
      "Model('$STT_MODEL', models_dir='$STT_MODELS_DIR')",
  },
};

function substitute(
  script: string,
  buildArgs: Record<string, string>,
): string[] {
  let resolved = script;
  for (const [key, value] of Object.entries(buildArgs)) {
    resolved = resolved.replaceAll(`$${key}`, value);
  }
  return ["python", "-c", resolved];
}

const aptInstall = (container: Container, packages: string[]): Container => packages.length === 0 ? container : container.withExec([
    "sh",
    "-c",
    `apt-get update && apt-get install -y --no-install-recommends ${packages.join(" ")} && rm -rf /var/lib/apt/lists/*`,
  ]);

/**
 * Builds one of the 4 Python sidecar images. `servicesSource` is the
 * `services/` directory (build context equivalent), so the shared
 * `sidecar-common` path dependency resolves the same way it does today.
 *
 * `hfToken` only applies to gated-model sidecars (tts-sidecar); passed for
 * any other kind, it is simply unused — matching today's opt-in bake
 * behavior (build without it and the container downloads weights at runtime).
 */
export function buildSidecar(
  servicesSource: Directory,
  name: SidecarName,
  hfToken?: Secret,
): Container {
  const config = SIDECAR_CONFIG[name];

  const uvBinary = dag
    .container()
    .from("ghcr.io/astral-sh/uv:latest")
    .file("/uv");

  let builder = dag
    .container()
    .from("python:3.12-slim")
    .withFile("/usr/local/bin/uv", uvBinary);

  const builderAptPackages =
    config.kind === "compiled-model"
      ? ["build-essential", ...config.extraBuilderAptPackages]
      : ["build-essential"];
  builder = aptInstall(builder, builderAptPackages);

  builder = builder
    .withEnvVariable("UV_COMPILE_BYTECODE", "1")
    .withEnvVariable("UV_LINK_MODE", "copy")
    .withEnvVariable("UV_PYTHON_DOWNLOADS", "never")
    .withDirectory(
      "/app/sidecar-common",
      servicesSource.directory("sidecar-common"),
    )
    .withWorkdir(`/app/${name}`)
    .withFile("pyproject.toml", servicesSource.file(`${name}/pyproject.toml`))
    .withFile("uv.lock", servicesSource.file(`${name}/uv.lock`))
    .withExec(["uv", "sync", "--no-dev", "--frozen"]);

  let runtime = dag
    .container()
    .from("python:3.12-slim")
    .withWorkdir("/app")
    .withEnvVariable("PYTHONUNBUFFERED", "1")
    .withEnvVariable("PYTHONDONTWRITEBYTECODE", "1")
    .withEnvVariable("PATH", "/app/.venv/bin:$PATH", { expand: true });

  for (const [key, value] of Object.entries(config.runtimeEnv ?? {})) {
    runtime = runtime.withEnvVariable(key, value);
  }

  const runtimeAptPackages =
    config.kind === "compiled-model"
      ? ["dumb-init", ...config.extraRuntimeAptPackages]
      : ["dumb-init"];
  runtime = aptInstall(runtime, runtimeAptPackages);

  runtime = runtime
    .withDirectory("/app/.venv", builder.directory(`/app/${name}/.venv`))
    .withFile("app.py", servicesSource.file(`${name}/app.py`));

  switch (config.kind) {
    case "minimal":
      break;
    case "gated-model":
      if (hfToken) {
        runtime = runtime
          .withSecretVariable("HF_TOKEN", hfToken)
          .withExec(substitute(config.bakeScript, config.buildArgs));
      }
      break;
    case "compiled-model":
      runtime = runtime.withExec(
        substitute(config.bakeScript, config.buildArgs),
      );
      break;
  }

  return runtime
    .withExposedPort(80)
    .withEntrypoint(["dumb-init", "--"])
    .withDefaultArgs([
      "python",
      "-m",
      "uvicorn",
      "app:app",
      "--host",
      "0.0.0.0",
      "--port",
      "80",
    ]);
}
