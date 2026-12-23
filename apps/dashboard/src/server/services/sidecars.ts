import { resolve } from "node:path";
import { isOk } from "@onrails/result";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { assertSafeUrl } from "@renkonos/web";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "~/server/middleware/session";

export type SidecarStatusDto = {
  id: SidecarId;
  name: string;
  role: string;
  url: string | null;
  configured: boolean;
  online: boolean;
  latencyMs: number | null;
  dockerControllable: boolean;
  details?: string;
};

export type DockerControlStatusDto = {
  available: boolean;
  details: string;
};

export const SIDECAR_IDS = [
  "tts",
  "stt",
  "extraction",
  "resolution",
  "searxng",
] as const;

export type SidecarId = (typeof SIDECAR_IDS)[number];
export type SidecarControlAction = "start" | "stop";

export type SidecarControlResult =
  | { ok: true; sidecarId: SidecarId; action: SidecarControlAction }
  | { ok: false; message: string };

type SidecarDef = {
  id: SidecarId;
  name: string;
  role: string;
  url: string | undefined;
  healthPath: string;
};

type LocalEndpoint = { hostname: string; port: number };

type DockerControlContext = {
  cwd: string;
  composeFile: string;
  status: DockerControlStatusDto;
};

type DockerCommandResult = {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
};

const SIDECAR_ID_SCHEMA = z.enum(SIDECAR_IDS);
const SIDECAR_CONTROL_ACTION_SCHEMA = z.enum(["start", "stop"]);
const DEFAULT_COMPOSE_FILE = "docker-compose.yml";
const DOCKER_PROJECT_DIR_ENV = "RENKONOS_DOCKER_PROJECT_DIR";
const DOCKER_COMPOSE_FILE_ENV = "RENKONOS_DOCKER_COMPOSE_FILE";
const DOCKER_CONTROL_ENV = "RENKONOS_DOCKER_CONTROL";

const DOCKER_SERVICES: Record<SidecarId, string> = {
  tts: "tts-sidecar",
  stt: "stt-sidecar",
  extraction: "extraction-sidecar",
  resolution: "resolution-sidecar",
  searxng: "searxng",
};

const DOCKER_PROFILES: Record<SidecarId, string> = {
  tts: "tts",
  stt: "stt",
  extraction: "extraction",
  resolution: "resolution",
  searxng: "searxng",
};

const LOCAL_ENDPOINTS: Record<SidecarId, readonly LocalEndpoint[]> = {
  tts: [
    { hostname: "tts-sidecar", port: 80 },
    { hostname: "localhost", port: 8088 },
    { hostname: "127.0.0.1", port: 8088 },
    { hostname: "::1", port: 8088 },
  ],
  stt: [
    { hostname: "stt-sidecar", port: 80 },
    { hostname: "localhost", port: 8089 },
    { hostname: "127.0.0.1", port: 8089 },
    { hostname: "::1", port: 8089 },
  ],
  extraction: [
    { hostname: "extraction-sidecar", port: 80 },
    { hostname: "localhost", port: 8086 },
    { hostname: "127.0.0.1", port: 8086 },
    { hostname: "::1", port: 8086 },
  ],
  resolution: [
    { hostname: "resolution-sidecar", port: 80 },
    { hostname: "localhost", port: 8087 },
    { hostname: "127.0.0.1", port: 8087 },
    { hostname: "::1", port: 8087 },
  ],
  searxng: [
    { hostname: "searxng", port: 8080 },
    { hostname: "localhost", port: 8888 },
    { hostname: "127.0.0.1", port: 8888 },
    { hostname: "::1", port: 8888 },
  ],
};

const normalizeHostname = (hostname: string): string =>
  hostname.toLowerCase().replace(/^\[|\]$/g, "");

function urlPort(parsed: URL): number {
  if (parsed.port) return Number(parsed.port);
  return parsed.protocol === "https:" ? 443 : 80;
}

function dockerControlDisabled(): boolean {
  const value = process.env[DOCKER_CONTROL_ENV]?.trim().toLowerCase();
  return value === "0" || value === "false" || value === "off";
}

const dockerProjectDir = (): string =>
  process.env[DOCKER_PROJECT_DIR_ENV]?.trim() || process.cwd();

function dockerComposeFile(projectDir: string): string {
  const configured =
    process.env[DOCKER_COMPOSE_FILE_ENV]?.trim() || DEFAULT_COMPOSE_FILE;
  return resolve(projectDir, configured);
}

async function runDockerCommand(
  args: readonly string[],
  cwd: string,
): Promise<DockerCommandResult> {
  try {
    const process = Bun.spawn(["docker", ...args], {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
      process.exited,
    ]);
    return { ok: exitCode === 0, exitCode, stdout, stderr };
  } catch {
    return {
      ok: false,
      exitCode: -1,
      stdout: "",
      stderr: "Docker is not available to the dashboard process.",
    };
  }
}

async function getDockerControlContext(): Promise<DockerControlContext> {
  const cwd = dockerProjectDir();
  const composeFile = dockerComposeFile(cwd);

  if (dockerControlDisabled()) {
    return {
      cwd,
      composeFile,
      status: {
        available: false,
        details: "Docker controls are disabled by server configuration.",
      },
    };
  }

  if (!(await Bun.file(composeFile).exists())) {
    return {
      cwd,
      composeFile,
      status: {
        available: false,
        details: "The configured Docker Compose file is not available.",
      },
    };
  }

  const compose = await runDockerCommand(["compose", "version"], cwd);
  if (!compose.ok) {
    return {
      cwd,
      composeFile,
      status: {
        available: false,
        details: "Docker Compose is not available to the dashboard process.",
      },
    };
  }

  const daemon = await runDockerCommand(["info"], cwd);
  return {
    cwd,
    composeFile,
    status: daemon.ok
      ? {
          available: true,
          details: "Docker controls ready.",
        }
      : {
          available: false,
          details:
            "The Docker daemon is not available to the dashboard process.",
        },
  };
}

export function getSidecarDockerCommand(
  sidecarId: SidecarId,
  action: SidecarControlAction,
  composeFile: string,
): string[] {
  const service = DOCKER_SERVICES[sidecarId];
  const profile = DOCKER_PROFILES[sidecarId];
  return action === "start"
    ? [
        "docker",
        "compose",
        "-f",
        composeFile,
        "--profile",
        profile,
        "up",
        "-d",
        "--no-build",
        service,
      ]
    : [
        "docker",
        "compose",
        "-f",
        composeFile,
        "--profile",
        profile,
        "stop",
        service,
      ];
}

function dockerFailureMessage(
  sidecarId: SidecarId,
  action: SidecarControlAction,
  result: DockerCommandResult,
): string {
  const output = result.stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);
  const verb = action === "start" ? "start" : "stop";
  return output
    ? `Could not ${verb} ${sidecarId}: ${output.slice(0, 240)}`
    : `Could not ${verb} ${sidecarId} with Docker Compose.`;
}

export function isKnownLocalSidecarUrl(
  rawUrl: string,
  sidecarId: SidecarId,
): boolean {
  try {
    const parsed = new URL(rawUrl);
    const hostname = normalizeHostname(parsed.hostname);
    const port = urlPort(parsed);
    return LOCAL_ENDPOINTS[sidecarId].some(
      (endpoint) => endpoint.hostname === hostname && endpoint.port === port,
    );
  } catch {
    return false;
  }
}

function hasUrlCredentials(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.username.length > 0 || parsed.password.length > 0;
  } catch {
    return false;
  }
}

function displayUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "[invalid URL]";
  }
}

function appendHealthPath(rawUrl: string, healthPath: string): string {
  const target = rawUrl.endsWith("/") ? rawUrl.slice(0, -1) : rawUrl;
  return healthPath ? `${target}${healthPath}` : target;
}

function resolveHostSidecarUrl(rawUrl: string, sidecarId: SidecarId): string {
  const hostPorts: Record<SidecarId, string> = {
    tts: "localhost:8088",
    stt: "localhost:8089",
    extraction: "localhost:8086",
    resolution: "localhost:8087",
    searxng: "localhost:8888",
  };
  const servicePorts: Record<SidecarId, string> = {
    tts: "tts-sidecar:80",
    stt: "stt-sidecar:80",
    extraction: "extraction-sidecar:80",
    resolution: "resolution-sidecar:80",
    searxng: "searxng:8080",
  };
  return rawUrl.replace(servicePorts[sidecarId], hostPorts[sidecarId]);
}

export function getSidecarPingUrls(
  rawUrl: string,
  sidecarId: SidecarId,
  healthPath: string,
): string[] {
  const primary = appendHealthPath(rawUrl, healthPath);
  if (!isKnownLocalSidecarUrl(rawUrl, sidecarId)) return [primary];

  const hostFallback = appendHealthPath(
    resolveHostSidecarUrl(rawUrl, sidecarId),
    healthPath,
  );
  return hostFallback === primary ? [primary] : [primary, hostFallback];
}

type PingResult = {
  ok: boolean;
  latencyMs: number | null;
  status: number;
};

async function tryPing(url: string): Promise<PingResult> {
  try {
    const start = performance.now();
    // The URL policy checked this address only, so do not follow it elsewhere.
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(1500),
    });
    const latencyMs = Math.round(performance.now() - start);
    return { ok: res.ok, latencyMs, status: res.status };
  } catch {
    return { ok: false, latencyMs: null, status: 0 };
  }
}

async function pingConfiguredSidecar(
  sc: SidecarDef,
  rawUrl: string,
): Promise<SidecarStatusDto> {
  let lastResult: PingResult = {
    ok: false,
    latencyMs: null,
    status: 0,
  };
  for (const pingUrl of getSidecarPingUrls(rawUrl, sc.id, sc.healthPath)) {
    const result = await tryPing(pingUrl);
    if (result.ok) {
      return {
        id: sc.id,
        name: sc.name,
        role: sc.role,
        url: displayUrl(rawUrl),
        configured: true,
        online: true,
        latencyMs: result.latencyMs,
        dockerControllable: isKnownLocalSidecarUrl(rawUrl, sc.id),
        details: `${result.latencyMs}ms latency`,
      };
    }
    lastResult = result;
  }

  return {
    id: sc.id,
    name: sc.name,
    role: sc.role,
    url: displayUrl(rawUrl),
    configured: true,
    online: false,
    latencyMs: null,
    dockerControllable: isKnownLocalSidecarUrl(rawUrl, sc.id),
    details: lastResult.status
      ? `HTTP ${lastResult.status}`
      : "Unreachable (container stopped or offline)",
  };
}

async function pingOneSidecar(sc: SidecarDef): Promise<SidecarStatusDto> {
  const rawUrl = sc.url?.trim();
  if (!rawUrl) {
    return {
      id: sc.id,
      name: sc.name,
      role: sc.role,
      url: null,
      configured: false,
      online: false,
      latencyMs: null,
      dockerControllable: true,
      details: "No URL configured in .env",
    };
  }

  const safeUrl = await assertSafeUrl(rawUrl, {
    allowPrivateAddresses: isKnownLocalSidecarUrl(rawUrl, sc.id),
  });
  if (!isOk(safeUrl) || hasUrlCredentials(rawUrl)) {
    return {
      id: sc.id,
      name: sc.name,
      role: sc.role,
      url: displayUrl(rawUrl),
      configured: true,
      online: false,
      latencyMs: null,
      dockerControllable: isKnownLocalSidecarUrl(rawUrl, sc.id),
      details: hasUrlCredentials(rawUrl)
        ? "URL credentials are not allowed"
        : "Probe blocked by URL policy",
    };
  }

  return pingConfiguredSidecar(sc, rawUrl);
}

export const getSidecarsStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<SidecarStatusDto[]> => {
    try {
      const loader = new SettingsLoader();
      const loaded = await loader.load();
      const settings = loaded._tag === "Ok" ? loaded.value : null;

      const sidecars: SidecarDef[] = [
        {
          id: "tts",
          name: "pocket-tts",
          role: "Text-to-Speech audio generation for assistant turns",
          url:
            settings?.voice?.tts?.sidecar?.url ??
            process.env.RENKONOS_TTS_SIDECAR_URL,
          healthPath: "/health",
        },
        {
          id: "stt",
          name: "Faster-Whisper STT",
          role: "Speech-to-Text push-to-talk dictation in composer",
          url:
            settings?.voice?.stt?.sidecar?.url ??
            process.env.RENKONOS_STT_SIDECAR_URL,
          healthPath: "/health",
        },
        {
          id: "extraction",
          name: "GLiNER + GLiREL",
          role: "Zero-shot entity & relation extraction for knowledge graph",
          url:
            settings?.inference?.extraction?.sidecar?.url ??
            process.env.RENKONOS_EXTRACTION_SIDECAR_URL,
          healthPath: "/health",
        },
        {
          id: "resolution",
          name: "Splink Resolution",
          role: "Entity deduplication and identity resolution",
          url:
            settings?.resolution?.sidecar?.url ??
            process.env.RENKONOS_SPLINK_URL,
          healthPath: "/health",
        },
        {
          id: "searxng",
          name: "SearXNG Metasearch",
          role: "Self-hosted privacy-preserving web search aggregator",
          url: process.env.RENKONOS_SEARXNG_URL,
          healthPath: "",
        },
      ];

      return await Promise.all(sidecars.map(pingOneSidecar));
    } catch {
      return [];
    }
  });

export const getSidecarControlStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(
    async (): Promise<DockerControlStatusDto> =>
      (await getDockerControlContext()).status,
  );

const sidecarControlInputSchema = z.object({
  sidecarId: SIDECAR_ID_SCHEMA,
  action: SIDECAR_CONTROL_ACTION_SCHEMA,
});

export const controlSidecar = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: z.input<typeof sidecarControlInputSchema>) =>
    sidecarControlInputSchema.parse(data),
  )
  .handler(async ({ context, data }): Promise<SidecarControlResult> => {
    if (context.user.role !== "admin") {
      return {
        ok: false,
        message: "Administrator access is required to control Docker.",
      };
    }

    const docker = await getDockerControlContext();
    if (!docker.status.available) {
      return { ok: false, message: docker.status.details };
    }

    const command = getSidecarDockerCommand(
      data.sidecarId,
      data.action,
      docker.composeFile,
    );
    const result = await runDockerCommand(command.slice(1), docker.cwd);
    return !result.ok
      ? {
          ok: false,
          message: dockerFailureMessage(data.sidecarId, data.action, result),
        }
      : { ok: true, sidecarId: data.sidecarId, action: data.action };
  });
