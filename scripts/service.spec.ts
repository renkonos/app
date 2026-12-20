import { describe, expect, test } from "bun:test";
import { unwrap } from "@onrails/result";
import {
  describePlan,
  LINUX_SERVICES,
  linuxServicesFor,
  localEnvPlan,
  packagesFromFiles,
  pinsNativeRuntime,
  planSync,
  renderPlist,
  SERVICES,
  selectByName,
  stableBunPath,
  xmlEscape,
} from "./service";

describe("scripts/service", () => {
  test("xmlEscape escapes &, <, >", () => {
    expect(xmlEscape("a&b<c>d")).toBe("a&amp;b&lt;c&gt;d");
  });

  test("SERVICES defines dashboard, worker, and mcp agents", () => {
    expect(SERVICES.map((s) => s.label)).toEqual([
      "local.renkonos.dashboard",
      "local.renkonos.worker",
      "local.renkonos.mcp",
    ]);
  });

  test("renderPlist produces valid launchd plist with env, paths, and KeepAlive", () => {
    const plist = renderPlist(
      {
        name: "dashboard",
        label: "local.renkonos.dashboard",
        pkg: "@renkonos/dashboard",
        args: [
          "/opt/homebrew/bin/bun",
          "run",
          "apps/dashboard/scripts/serve.ts",
        ],
        env: { NODE_ENV: "production", PORT: "4860" },
      },
      "/opt/homebrew/bin:/usr/bin",
      "/Users/dev/renkonos",
      "/Users/dev/.renkonos/logs",
    );

    expect(plist).toContain("<string>local.renkonos.dashboard</string>");
    expect(plist).toContain("<string>/Users/dev/renkonos</string>");
    expect(plist).toContain(
      "<string>/Users/dev/.renkonos/logs/dashboard.log</string>",
    );
    expect(plist).toContain(
      "<key>NODE_ENV</key>\n    <string>production</string>",
    );
    expect(plist).toContain(
      "<key>PATH</key>\n    <string>/opt/homebrew/bin:/usr/bin</string>",
    );
    expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
    expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
  });

  test("LINUX_SERVICES mirrors the compose app services", async () => {
    const compose = Bun.YAML.parse(
      await Bun.file(
        `${import.meta.dir}/../iac/docker-compose.prod-gpu.yml`,
      ).text(),
    ) as { services: Record<string, { command?: string }> };
    for (const spec of LINUX_SERVICES) {
      expect(compose.services[spec.name]?.command).toBe(
        `bun run ${spec.script}`,
      );
    }
  });

  test("a local Linux install runs the macOS set, bound to loopback", () => {
    const local = linuxServicesFor(false);
    expect(local.map((s) => s.name)).toEqual([
      "dashboard",
      "mcp-server",
      "ingestion-worker",
    ]);
    expect(linuxServicesFor(true)).toEqual(LINUX_SERVICES);
    const binds = local.flatMap((s) =>
      Object.entries(localEnvPlan(s).unit)
        .filter(([key]) => key === "HOST" || key === "MCP_BIND_HOST")
        .map(([, value]) => value),
    );
    expect(binds).toEqual(["127.0.0.1", "127.0.0.1"]);
    // Secrets come from the checkout's .env, never the unit's env file.
    for (const spec of local) {
      expect(localEnvPlan(spec).file).toEqual({ NODE_ENV: "production" });
    }
  });

  test.each([
    ["RENKONOS_RUNTIME=native", true],
    ['RENKONOS_RUNTIME="native"', true],
    ["export RENKONOS_RUNTIME=native", true],
    ["A=1\nRENKONOS_RUNTIME=native\nB=2", true],
    ["RENKONOS_RUNTIME=docker", false],
    ["# RENKONOS_RUNTIME=native", false],
    ["RENKONOS_RUNTIME=natives", false],
    ["POSTGRES_PASSWORD=x", false],
  ])("pinsNativeRuntime(%j) → %j", (text, expected) => {
    expect(pinsNativeRuntime(text)).toBe(expected);
  });

  test("selectByName defaults to all, filters, and rejects unknown names", () => {
    const names = (picked: readonly string[]) =>
      unwrap(selectByName(SERVICES, picked)).map((s) => s.name);
    expect(names([])).toEqual(["dashboard", "worker", "mcp"]);
    expect(names(["mcp"])).toEqual(["mcp"]);
    expect(() => names(["nope"])).toThrow("unknown service: nope");
  });

  describe("planSync", () => {
    const plan = (packages: readonly string[] | "all", files: string[] = []) =>
      planSync(SERVICES, {
        packages: packages === "all" ? "all" : new Set(packages),
        files,
      });

    test("unknown baseline deploys everything", () => {
      expect(plan("all")).toEqual({
        install: true,
        migrate: true,
        build: true,
        restart: ["dashboard", "worker", "mcp"],
      });
    });

    test("restarts only services whose package is affected", () => {
      expect(plan(["@renkonos/mcp-server"])).toEqual({
        install: false,
        migrate: false,
        build: false,
        restart: ["mcp"],
      });
    });

    test("builds only when the dashboard is affected", () => {
      const p = plan(["@renkonos/ui", "@renkonos/dashboard"]);
      expect(p.build).toBe(true);
      expect(p.restart).toEqual(["dashboard"]);
    });

    test("lockfile and migration changes add install and migrate", () => {
      const p = plan([], ["bun.lock", "packages/storage/drizzle/0028_new.sql"]);
      expect(p).toMatchObject({ install: true, migrate: true, build: false });
    });

    test("describePlan summarises steps in order", () => {
      expect(describePlan(plan([]))).toBe("nothing to do");
      expect(describePlan(plan(["@renkonos/dashboard"], ["bun.lock"]))).toBe(
        "bun install → build dashboard → restart dashboard",
      );
    });
  });
});

describe("stableBunPath", () => {
  const cellar = "/opt/homebrew/Cellar/bun/1.4.0/bin/bun";

  test("swaps a Homebrew Cellar path for the prefix symlink", () => {
    expect(stableBunPath(cellar, () => true)).toBe("/opt/homebrew/bin/bun");
  });

  test("keeps the Cellar path when the symlink is missing", () => {
    expect(stableBunPath(cellar, () => false)).toBe(cellar);
  });

  test("leaves non-Homebrew installs alone", () => {
    const home = "/home/me/.bun/bin/bun";
    expect(stableBunPath(home, () => true)).toBe(home);
  });
});

describe("packagesFromFiles", () => {
  const svc = [
    { pkg: "dash", args: ["bun", "run", "apps/dashboard/scripts/serve.ts"] },
    { pkg: "mcp", args: ["bun", "run", "apps/mcp-server/index.ts"] },
  ];
  test.each([
    [["docs/INSTALL.md", "apps/www/src/x.ts", "README.md"], []],
    [["apps/dashboard/src/a.tsx"], ["dash"]],
    [["apps/mcp-server/index.ts", "scripts/doctor.ts"], ["mcp"]],
    [["apps/unknown/x.ts"], []],
  ])("%p touches only %p", (files, pkgs) => {
    expect(packagesFromFiles(svc, files)).toEqual(new Set(pkgs));
  });
  test.each([["packages/core/x.ts"], ["bun.lock"], ["package.json"]])(
    "%s touches all",
    (file) => {
      expect(packagesFromFiles(svc, [file])).toBe("all");
    },
  );
});
