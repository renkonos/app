import { match } from "@onrails/pattern";

/**
 * The locator vocabulary the `chrome-driver` skill established, kept
 * character-for-character so a batch of commands written against the skill
 * transfers to `browser_run` unchanged:
 *
 * - `text=Some label`   — substring text match
 * - `role=button:Save`  — accessible role, optionally + accessible name
 * - `sel=.foo > li`     — explicit CSS
 * - anything else       — CSS, including puppeteer's own pseudo-classes
 *   (`::-p-text(New)`, `:scope >>> button`), which is why a bare string is never
 *   quoted or escaped here.
 */
export type LocatorSpec =
  | { kind: "text"; text: string }
  | { kind: "role"; role: string; name?: string }
  | { kind: "css"; selector: string };

export function parseLocator(raw: string): LocatorSpec {
  const spec = raw.trim();

  if (spec.startsWith("text=")) {
    return { kind: "text", text: spec.slice("text=".length) };
  }
  if (spec.startsWith("role=")) {
    const value = spec.slice("role=".length);
    const separator = value.indexOf(":");
    return separator === -1
      ? { kind: "role", role: value }
      : {
          kind: "role",
          role: value.slice(0, separator),
          name: value.slice(separator + 1),
        };
  }
  if (spec.startsWith("sel=")) {
    return { kind: "css", selector: spec.slice("sel=".length) };
  }
  return { kind: "css", selector: spec };
}

/**
 * Escapes a value for a puppeteer `::-p-` pseudo-selector argument. Only the
 * closing paren and backslash can terminate one, so text carrying either — a
 * label like `Delete (forever)` — must not be pasted in raw.
 */
const escapePseudoArgument = (value: string): string =>
  value.replace(/\\/g, "\\\\").replace(/\)/g, "\\)");

/**
 * Compiles the spec into a puppeteer selector string.
 *
 * Puppeteer resolves a selector to its first match, which is the behaviour we
 * want: pages legitimately render the same control twice (a responsive layout
 * with both a mobile and desktop nav), and failing on that would be useless.
 * The trade is that an ambiguous locator silently picks one rather than
 * reporting the ambiguity — narrow with `sel=` scoping when a screenshot looks
 * wrong.
 *
 * `::-p-text()` matches the *smallest* element containing the text, and
 * `::-p-aria()` takes the accessible role and name — so the `text=`/`role=`
 * vocabulary the `chrome-driver` skill established survives the move off
 * Playwright unchanged from a caller's point of view.
 */
export const resolveLocator = (raw: string): string =>
  match(parseLocator(raw))
    .with(
      { kind: "text" },
      (spec) => `::-p-text(${escapePseudoArgument(spec.text)})`,
    )
    .with({ kind: "role" }, (spec) =>
      spec.name === undefined
        ? `::-p-aria([role="${spec.role}"])`
        : `::-p-aria([name="${escapePseudoArgument(spec.name)}"][role="${spec.role}"])`,
    )
    .with({ kind: "css" }, (spec) => spec.selector)
    .exhaustive();
