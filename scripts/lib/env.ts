/**
 * `.env` parsing and small CLI arg helpers for scripts.
 */

/**
 * Parse a `.env` file into a flat map (ignores comments + blank lines).
 *
 * Not `parseEnv` from node:util: that ends an unquoted value at any `#`, but
 * Compose and the shell, which also read `.env.prod`, need a space before it.
 * `POSTGRES_PASSWORD=abc#def` must stay whole here.
 */
export async function parseEnv(file: string): Promise<Record<string, string>> {
  const f = Bun.file(file);
  if (!(await f.exists())) return {};
  const out: Record<string, string> = {};
  for (const line of (await f.text()).split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    let value = trimmed.slice(eq + 1).trim();
    const hash = value.indexOf(" #"); // strip inline comment
    if (hash !== -1) value = value.slice(0, hash).trim();
    out[trimmed.slice(0, eq).trim()] = value.replace(/^['"]|['"]$/g, "");
  }
  return out;
}

type CliEnvArgOpts = { pattern: RegExp; usage: string };

/**
 * Reads + validates the env-name CLI arg (`argv[2]`), printing usage and
 * exiting non-zero on a miss. Returns the validated value.
 */
export function cliEnvArg(opts: CliEnvArgOpts): string {
  const env = process.argv[2];
  if (!env || !opts.pattern.test(env)) {
    console.error(`${opts.usage}\nProvided: ${env ?? "(none)"}`);
    process.exit(1);
  }
  return env;
}

/**
 * Keys whose value in `process.env` differs from `fileEnv`. Bun lets an
 * exported shell variable win over `.env`, so the CLI and doctor see the shell
 * value while launchd/systemd services (no login shell) read the file. Values
 * using `$VAR` expansion are skipped: Bun expands them, this parser doesn't.
 */
export const shellEnvOverrides = (
  fileEnv: Readonly<Record<string, string>>,
  env: Readonly<Record<string, string | undefined>>,
): string[] =>
  Object.entries(fileEnv)
    .filter(
      ([key, value]) =>
        !value.includes("$") && env[key] !== undefined && env[key] !== value,
    )
    .map(([key]) => key);
