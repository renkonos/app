import type { ConsoleLine } from "./session";

const MAX_CONSOLE_LINES = 100;
const MAX_CONSOLE_LINE_CHARS = 300;

/**
 * Appends one console message to `lines` in place: truncated to a readable
 * length, consecutive repeats collapsed into `count`, and the buffer capped so
 * a page logging in a loop can't grow it without bound.
 */
export const recordConsoleLine = (
  lines: ConsoleLine[],
  type: string,
  text: string,
): void => {
  const line =
    text.length > MAX_CONSOLE_LINE_CHARS
      ? `${text.slice(0, MAX_CONSOLE_LINE_CHARS)} …`
      : text;
  const previous = lines.at(-1);
  if (previous && previous.type === type && previous.text === line) {
    previous.count += 1;
    return;
  }
  if (lines.length >= MAX_CONSOLE_LINES) return;
  lines.push({ type, text: line, count: 1 });
};

export const errorsOnly = (lines: readonly ConsoleLine[]): ConsoleLine[] =>
  lines.filter((line) => line.type === "error");
