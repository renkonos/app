/**
 * `bun scripts/check-commit-msg.ts <file>` — conventional-commit check for the
 * commit-msg hook (AGENTS.md §8). Same blocking rules as
 * `@commitlint/config-conventional`.
 */
import { red, yellow } from "./lib";

const TYPES: readonly string[] = [
  "feat",
  "fix",
  "refactor",
  "perf",
  "docs",
  "test",
  "chore",
  "build",
  "ci",
  "style",
  "revert",
];

const MAX_LENGTH = 100;
const HEADER = /^(\w*)(?:\((.*)\))?!?: (.*)$/;
const SCISSORS = "# ------------------------ >8 ------------------------";

/** Git words these subjects itself (merge, revert, autosquash). */
const GENERATED =
  /^(Merge (pull request|branch|tag|remote-tracking branch) |Merge .+ into |[Rr]e(vert|apply) |(amend|fixup|squash)!)/;

/** Lines that cannot wrap: a URL, or a trailer that ends in an email. */
const UNWRAPPABLE = /\bhttps?:\/\/\S+|^[\w-]+:\s.*<[^<>\s@]+@[^<>\s@]+>\s*$/;

type Rule = {
  readonly broken: boolean;
  readonly message: string;
  /** Printed, but does not block the commit. */
  readonly warnOnly?: true;
};

/** The message as git stores it: no comments, no diff below the scissors. */
const messageLines = (raw: string): string[] => {
  const lines = raw.split(/\r?\n/);
  const cut = lines.indexOf(SCISSORS);
  const kept = (cut === -1 ? lines : lines.slice(0, cut)).filter(
    (line) => !line.startsWith("#"),
  );
  const start = kept.findIndex((line) => line !== "");
  return start === -1 ? [] : kept.slice(start);
};

export const brokenRules = (raw: string): readonly Rule[] => {
  const [header, ...body] = messageLines(raw);
  if (header === undefined || GENERATED.test(header)) return [];
  const [, type = "", , subject = ""] = HEADER.exec(header) ?? [];
  const rules: readonly Rule[] = [
    {
      broken: type === "" || subject === "",
      message: "header must be `type(scope): subject`",
    },
    {
      broken: type !== "" && !TYPES.includes(type),
      message: `type must be one of: ${TYPES.join(", ")}`,
    },
    {
      broken: /^\s*\p{Lu}/u.test(subject),
      message: "subject must not start with an upper-case letter",
    },
    {
      broken: header.endsWith(".") && !header.endsWith("..."),
      message: "subject must not end with a full stop",
    },
    {
      broken: header !== header.trim(),
      message: "header must not start or end with whitespace",
    },
    {
      broken: header.length > MAX_LENGTH,
      message: `header must be ${MAX_LENGTH} characters or fewer (now ${header.length})`,
    },
    {
      broken: body.some(
        (line) => line.length > MAX_LENGTH && !UNWRAPPABLE.test(line),
      ),
      message: `body lines must be ${MAX_LENGTH} characters or fewer`,
    },
    {
      broken: Boolean(body[0]),
      message: "body must have a leading blank line",
      warnOnly: true,
    },
  ];
  return rules.filter((rule) => rule.broken);
};

if (import.meta.main) {
  const [file] = process.argv.slice(2);
  if (!file) {
    console.error("Usage: bun scripts/check-commit-msg.ts <message-file>");
    process.exit(2);
  }
  const broken = brokenRules(await Bun.file(file).text());
  for (const { message, warnOnly } of broken) {
    console.error(warnOnly ? yellow(`⚠ ${message}`) : red(`✖ ${message}`));
  }
  process.exit(broken.some((rule) => !rule.warnOnly) ? 1 : 0);
}
