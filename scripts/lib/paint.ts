/**
 * Terminal colours for scripts. Style only when stdout is a TTY and NO_COLOR
 * is unset so piped / CI output stays plain.
 */
import { styleText } from "node:util";

type Style = Parameters<typeof styleText>[0];

const useColor = Boolean(process.stdout.isTTY) && process.env.NO_COLOR == null;

/** Apply one or more `styleText` styles (e.g. `"green"`, `["dim", "cyan"]`). */
export const paint = (style: Style, s: string): string =>
  useColor ? styleText(style, s) : s;

export const green = (s: string) => paint("green", s);
export const yellow = (s: string) => paint("yellow", s);
export const red = (s: string) => paint("red", s);
export const cyan = (s: string) => paint("cyan", s);
export const magenta = (s: string) => paint("magenta", s);
export const dim = (s: string) => paint("dim", s);
export const bold = (s: string) => paint("bold", s);
