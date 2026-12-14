import type { ResultAsync } from "@onrails/result";
import { tryAsync } from "@renkonos/core";
import type { Subprocess } from "bun";
import { z } from "zod";

/**
 * Line client for one `belt webdriver --repl --json --end-marker <nonce>`
 * process. Each command is one stdin line; belt answers with zero or one JSON
 * object per step, then the marker on its own line. JSON keeps multi-line
 * payloads (`text`, `html`, `eval`) on one line, so the marker can't collide.
 */

/** One step's answer, as `--json` prints it. */
export type BeltReply =
  | { ok: true; value?: unknown; warn?: string }
  | { ok: false; error: string };

export interface BeltClientOptions {
  /** Executable plus its arguments; the client appends the REPL flags. */
  command: readonly string[];
  /**
   * Backstop for a hung process. belt enforces its own `--timeout` per step,
   * so this only fires when the process itself stops answering.
   */
  replyTimeoutMs: number;
}

interface Pending {
  resolve: (reply: BeltReply) => void;
  reject: (error: Error) => void;
}

const STDERR_TAIL_CHARS = 2_000;

/** Escapes belt's REPL honours inside double quotes (belt 0.19+). */
const ESCAPES: Readonly<Record<string, string>> = {
  "\\": "\\\\",
  '"': '\\"',
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/** Double-quotes an argument unless it is a plain token. */
export const quoteArg = (arg: string): string =>
  /^[^\s"'\\#]+$/.test(arg)
    ? arg
    : `"${arg.replace(/[\\"\n\r\t]/g, (c) => ESCAPES[c] ?? c)}"`;

const stepSchema = z.union([
  z.object({
    ok: z.literal(true),
    value: z.unknown().optional(),
    warn: z.string().optional(),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

/** Last JSON object in a reply block; no object (e.g. `close`) means ok. */
export const parseReply = (lines: readonly string[]): BeltReply => {
  const json = lines.filter((line) => line.startsWith("{")).at(-1);
  if (json === undefined) return { ok: true };
  const step = stepSchema.parse(JSON.parse(json));
  return step.ok
    ? {
        ok: true,
        value: step.value,
        ...(step.warn === undefined ? {} : { warn: step.warn }),
      }
    : step;
};

export class BeltClient {
  #proc: Subprocess<"pipe", "pipe", "pipe">;
  #marker = `__renkonos_end_${crypto.randomUUID()}__`;
  #replyTimeoutMs: number;
  #pending?: Pending;
  #queue: Promise<unknown> = Promise.resolve();
  #stderr = "";
  #exitError?: Error;

  constructor(options: BeltClientOptions) {
    this.#replyTimeoutMs = options.replyTimeoutMs;
    this.#proc = Bun.spawn(
      [
        ...options.command,
        "--repl",
        "--json",
        "--keep-going",
        "--end-marker",
        this.#marker,
      ],
      { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
    );
    void this.#readStdout();
    void this.#readStderr();
  }

  /** True once the process has exited or been killed. */
  get exited(): boolean {
    return this.#exitError !== undefined;
  }

  /** Sends one command line; commands queue so replies never interleave. */
  send(verb: string, ...args: string[]): ResultAsync<BeltReply, Error> {
    const line = [verb, ...args.map(quoteArg)].join(" ");
    const next = this.#queue.then(() => this.#roundTrip(line));
    this.#queue = next.catch(() => undefined);
    return tryAsync(next);
  }

  /** Asks belt to close the browser, then kills it if it hasn't exited. */
  async close(graceMs = 2_000): Promise<void> {
    if (!this.exited) {
      await this.send("close").match(
        () => undefined,
        () => undefined,
      );
    }
    const timer = setTimeout(() => this.#proc.kill(), graceMs);
    await this.#proc.exited;
    clearTimeout(timer);
  }

  kill(): void {
    this.#proc.kill();
  }

  #roundTrip(line: string): Promise<BeltReply> {
    if (this.#exitError) return Promise.reject(this.#exitError);
    return new Promise<BeltReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending = undefined;
        this.#proc.kill();
        reject(
          new Error(`belt did not answer within ${this.#replyTimeoutMs}ms`),
        );
      }, this.#replyTimeoutMs);
      this.#pending = {
        resolve: (reply) => {
          clearTimeout(timer);
          resolve(reply);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      try {
        this.#proc.stdin.write(`${line}\n`);
        this.#proc.stdin.flush();
      } catch (error) {
        this.#pending?.reject(
          new Error(`belt is not accepting input: ${(error as Error).message}`),
        );
        this.#pending = undefined;
      }
    });
  }

  async #readStdout(): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    let block: string[] = [];
    for await (const chunk of this.#proc.stdout) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line === this.#marker) {
          this.#settle(block);
          block = [];
        } else {
          block.push(line);
        }
        newline = buffer.indexOf("\n");
      }
    }
    const code = await this.#proc.exited;
    const tail = this.#stderr.trim();
    this.#exitError = new Error(
      `belt exited (code ${code})${tail ? `: ${tail}` : ""}`,
    );
    this.#pending?.reject(this.#exitError);
    this.#pending = undefined;
  }

  #settle(block: readonly string[]): void {
    const pending = this.#pending;
    this.#pending = undefined;
    if (!pending) return;
    try {
      pending.resolve(parseReply(block));
    } catch (error) {
      pending.reject(
        new Error(`unreadable belt reply: ${(error as Error).message}`),
      );
    }
  }

  async #readStderr(): Promise<void> {
    const decoder = new TextDecoder();
    for await (const chunk of this.#proc.stderr) {
      this.#stderr = (
        this.#stderr + decoder.decode(chunk, { stream: true })
      ).slice(-STDERR_TAIL_CHARS);
    }
  }
}
