#!/usr/bin/env bun
/**
 * Stand-in for `belt webdriver --repl --json --end-marker <m>`, for unit specs.
 * Answers by verb with prepared `--json` lines; a few verbs misbehave on
 * purpose: `hover` never answers, `press` crashes mid-command.
 */
const argv = Bun.argv.slice(2);
const marker = argv[argv.indexOf("--end-marker") + 1];
let step = 0;

const reply = (body: Record<string, unknown>): true => {
  step += 1;
  process.stdout.write(`${JSON.stringify({ step, ...body })}\n${marker}\n`);
  return true;
};

const answer = (line: string): boolean => {
  const space = line.indexOf(" ");
  const verb = space === -1 ? line : line.slice(0, space);
  const rest = space === -1 ? "" : line.slice(space + 1);
  switch (verb) {
    case "url":
      return reply({ verb, ok: true, value: JSON.stringify(argv) });
    case "text":
      return reply({ verb, ok: true, value: "line1\nline2" });
    case "click":
      return reply({ verb, ok: false, error: `no element matched ${rest}` });
    case "console":
      return reply({
        verb,
        ok: true,
        value: [
          "log: hi",
          "warning: w",
          "error: e",
          "error: e",
          "exception: Error: late\n    at x",
        ],
      });
    case "screenshot":
      return reply({
        verb,
        ok: true,
        warn: "shot.png (near-blank, 3 KB)",
        value: { bytes: 2667, path: rest.split(" ")[0] },
      });
    case "hover":
      return false;
    case "press":
      process.stderr.write("chrome crashed\n");
      process.exit(3);
      return false;
    case "close":
      process.stdout.write(`${marker}\n`);
      process.exit(0);
      return false;
    default:
      // Echo the raw argument text so a spec can assert how it was quoted.
      return reply({ verb, ok: true, value: rest });
  }
};

let buffer = "";
for await (const chunk of Bun.stdin.stream()) {
  buffer += new TextDecoder().decode(chunk);
  let newline = buffer.indexOf("\n");
  while (newline !== -1) {
    answer(buffer.slice(0, newline));
    buffer = buffer.slice(newline + 1);
    newline = buffer.indexOf("\n");
  }
}
