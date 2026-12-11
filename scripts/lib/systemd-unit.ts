/**
 * systemd `--user` unit rendering for the native Linux prod install
 * (`scripts/service.ts`). Pure string building so it stays unit-testable.
 */

export type SystemdSpec = {
  /** Unit stem: `renkonos-<name>.service`. */
  readonly name: string;
  readonly description: string;
  readonly args: readonly string[];
  readonly workingDir: string;
  /** Secret-bearing env, kept out of the unit file itself. */
  readonly envFile: string;
  /** Non-secret per-service env, inline in the unit. */
  readonly env: Readonly<Record<string, string>>;
  /** Mirrors compose `deploy.resources.limits.cpus`. */
  readonly cpus: number;
  /** Mirrors compose `deploy.resources.limits.memory` (systemd syntax: `2G`). */
  readonly memory: string;
};

export const unitName = (name: string): string => `renkonos-${name}.service`;

/** systemd `Environment=` takes one quoted `KEY=value` assignment per line. */
const envLine = ([key, value]: readonly [string, string]): string =>
  `Environment="${key}=${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** Whitespace-separated, so any arg with a space must be quoted. */
const execArg = (arg: string): string =>
  /[\s"'\\]/.test(arg)
    ? `"${arg.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`
    : arg;

export const renderUnit = (spec: SystemdSpec): string =>
  `[Unit]
Description=${spec.description}
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${spec.workingDir}
EnvironmentFile=${spec.envFile}
${Object.entries(spec.env).map(envLine).join("\n")}
ExecStart=${spec.args.map(execArg).join(" ")}

# Postgres lives in docker and can come up after this user manager does, so
# a failed start is retried instead of left dead.
Restart=always
RestartSec=5

# Same ceilings the compose deploy.resources.limits applied.
CPUQuota=${spec.cpus * 100}%
MemoryMax=${spec.memory}

SyslogIdentifier=${unitName(spec.name).replace(/\.service$/, "")}

[Install]
WantedBy=default.target
`;
