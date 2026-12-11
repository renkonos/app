import { describe, expect, test } from "bun:test";
import { unwrapErr, unwrapOk } from "@onrails/result";
import { renderEnvFile, rewriteHosts, toNativeEnv } from "./native-env";
import { renderUnit } from "./systemd-unit";

const PROD = {
  POSTGRES_PASSWORD: "pw",
  RENKONOS_API_KEY: "api",
  WEB_EXTRACTOR_TOKEN: "we",
  RENKONOS_RERANKER_TOKEN: "rr",
  RENKONOS_EXTRACTION_SIDECAR_TOKEN: "ex",
  RENKONOS_SPLINK_TOKEN: "sp",
  RENKONOS_STT_SIDECAR_TOKEN: "st",
  RENKONOS_OLLAMA_HOST: "http://host.docker.internal:11434",
  RENKONOS_SEARXNG_URL: "http://searxng:8080",
  RENKONOS_BROWSER_CDP_ENDPOINT: "ws://browser:3000",
};

const composeAnchorKeys = async (): Promise<string[]> => {
  const text = await Bun.file(
    `${import.meta.dir}/../../iac/docker-compose.prod-gpu.yml`,
  ).text();
  const compose = Bun.YAML.parse(text) as Record<
    string,
    Record<string, string>
  >;
  return Object.keys(compose["x-renkonos-env"] ?? {}).sort();
};

describe("native-env", () => {
  test("covers exactly the keys of compose's x-renkonos-env anchor", async () => {
    expect(Object.keys(unwrapOk(toNativeEnv(PROD))).sort()).toEqual(
      await composeAnchorKeys(),
    );
  });

  test("no value still points at a compose-network hostname", () => {
    const env = unwrapOk(toNativeEnv(PROD));
    const dockerHosts =
      /(?:\/\/|@)(postgres|web-extractor|reranker|extraction-sidecar|resolution-sidecar|stt-sidecar|tts-sidecar|searxng|browser|ollama|host\.docker\.internal)(?=:\d|\/|$)/;
    for (const [key, value] of Object.entries(env)) {
      expect(`${key}=${value}`).not.toMatch(dockerHosts);
    }
  });

  test("rewrites services to their published loopback ports", () => {
    const env = unwrapOk(toNativeEnv({ ...PROD, SEARXNG_PORT: "9999" }));
    expect(env.DATABASE_URL).toBe(
      "postgres://postgres:pw@127.0.0.1:5432/postgres",
    );
    expect(env.RENKONOS_RERANKER_URL).toBe("http://127.0.0.1:8085");
    expect(env.RENKONOS_EXTRACTION_SIDECAR_URL).toBe("http://127.0.0.1:8086");
    expect(env.RENKONOS_SPLINK_URL).toBe("http://127.0.0.1:8087");
    expect(env.RENKONOS_STT_SIDECAR_URL).toBe("http://127.0.0.1:8089");
    expect(env.RENKONOS_WEB_EXTRACTOR_URL).toBe("http://127.0.0.1:4862");
    expect(env.RENKONOS_OLLAMA_HOST).toBe("http://127.0.0.1:11434");
    expect(env.RENKONOS_SEARXNG_URL).toBe("http://127.0.0.1:9999");
    expect(env.RENKONOS_BROWSER_CDP_ENDPOINT).toBe("ws://127.0.0.1:3000");
  });

  test("a missing required secret is an Err naming the key", () => {
    const { RENKONOS_API_KEY: _omitted, ...rest } = PROD;
    expect(unwrapErr(toNativeEnv(rest)).message).toContain("RENKONOS_API_KEY");
  });

  test("rewriteHosts leaves external URLs alone", () => {
    expect(rewriteHosts(PROD, "https://api.example.com:443/x")).toBe(
      "https://api.example.com:443/x",
    );
  });

  test("renderEnvFile quotes and escapes", () => {
    expect(renderEnvFile({ A: 'x "y" \\ #z' })).toBe('A="x \\"y\\" \\\\ #z"\n');
  });
});

describe("systemd-unit", () => {
  test("renders limits, env file and restart policy", () => {
    const unit = renderUnit({
      name: "dashboard",
      description: "RenkonOS dashboard",
      args: ["/usr/local/bin/bun", "run", "apps/dashboard/scripts/serve.ts"],
      workingDir: "/opt/renkonos",
      envFile: "/home/u/.config/renkonos/dashboard.env",
      env: { PORT: "4860" },
      cpus: 4,
      memory: "2G",
    });
    expect(unit).toContain(
      "EnvironmentFile=/home/u/.config/renkonos/dashboard.env",
    );
    expect(unit).toContain('Environment="PORT=4860"');
    expect(unit).toContain(
      "ExecStart=/usr/local/bin/bun run apps/dashboard/scripts/serve.ts",
    );
    expect(unit).toContain("CPUQuota=400%");
    expect(unit).toContain("MemoryMax=2G");
    expect(unit).toContain("Restart=always");
    expect(unit).toContain("WantedBy=default.target");
    expect(unit).toContain("SyslogIdentifier=renkonos-dashboard");
  });
});
