export interface ExecOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Buffer stdout/stderr instead of streaming to the terminal (used for --json output). */
  capture?: boolean;
}

export interface ExecResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Thin `Bun.spawn` wrapper: array args (no shell injection), streams by default. */
export async function exec(
  command: string[],
  opts: ExecOptions = {},
): Promise<ExecResult> {
  const proc = Bun.spawn(command, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    stdout: opts.capture ? "pipe" : "inherit",
    stderr: opts.capture ? "pipe" : "inherit",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    opts.capture ? new Response(proc.stdout).text() : Promise.resolve(""),
    opts.capture ? new Response(proc.stderr).text() : Promise.resolve(""),
    proc.exited,
  ]);

  return { ok: exitCode === 0, exitCode, stdout, stderr };
}
