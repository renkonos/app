import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * Shiki language id (see `~/lib/code-language.ts`) → CM6 extension loader.
 * Dynamic `import()` per language so a given artifact only fetches the one
 * `@codemirror/lang-*` (or `@codemirror/legacy-modes` stream-mode) grammar
 * it needs, instead of bundling all of them into the already-lazy editor
 * chunk — that flattened `LANGUAGE_EXTENSIONS` map into one eager import
 * per language, which pushed the chunk well past the size this feature's
 * own bundle-size risk note flagged.
 */
const LANGUAGE_EXTENSION_LOADERS: Record<string, () => Promise<Extension>> = {
  typescript: async () =>
    (await import("@codemirror/lang-javascript")).javascript({
      typescript: true,
    }),
  tsx: async () =>
    (await import("@codemirror/lang-javascript")).javascript({
      jsx: true,
      typescript: true,
    }),
  javascript: async () =>
    (await import("@codemirror/lang-javascript")).javascript(),
  jsx: async () =>
    (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  json: async () => (await import("@codemirror/lang-json")).json(),
  python: async () => (await import("@codemirror/lang-python")).python(),
  html: async () => (await import("@codemirror/lang-html")).html(),
  css: async () => (await import("@codemirror/lang-css")).css(),
  sql: async () => (await import("@codemirror/lang-sql")).sql(),
  markdown: async () => (await import("@codemirror/lang-markdown")).markdown(),
  go: async () =>
    StreamLanguage.define(
      (await import("@codemirror/legacy-modes/mode/go")).go,
    ),
  rust: async () =>
    StreamLanguage.define(
      (await import("@codemirror/legacy-modes/mode/rust")).rust,
    ),
  yaml: async () =>
    StreamLanguage.define(
      (await import("@codemirror/legacy-modes/mode/yaml")).yaml,
    ),
  bash: async () =>
    StreamLanguage.define(
      (await import("@codemirror/legacy-modes/mode/shell")).shell,
    ),
};

/**
 * CM6 language extension for a resolved language id, or none for plain
 * text/unrecognized languages.
 */
export async function languageExtensionFor(
  language: string | null,
): Promise<Extension[]> {
  if (!language) return [];
  const load = LANGUAGE_EXTENSION_LOADERS[language];
  return !load ? [] : [await load()];
}

/**
 * Theme via CSS custom properties (`--foreground`, `--border`, `--muted`,
 * `--ring`, …) rather than a preset theme package, so every dashboard theme
 * family gets the editor styled for free through the same tokens the rest
 * of the chrome already uses. Ported from the same author's
 * `~/dev/mdreadr` `DocumentEditor.tsx`.
 */
export const editorThemeFor = (isDark: boolean): Extension =>
  EditorView.theme(
    {
      "&": {
        backgroundColor: "transparent",
        color: "var(--foreground)",
        fontFamily: "var(--font-mono)",
        fontSize: "13px",
      },
      ".cm-content": {
        fontFamily: "var(--font-mono)",
        padding: "12px 0",
      },
      "&.cm-focused": {
        outline: "none",
      },
      ".cm-scroller": {
        overflow: "auto",
      },
      ".cm-gutters": {
        backgroundColor: "color-mix(in srgb, var(--muted) 50%, transparent)",
        color: "var(--muted-foreground)",
        border: "none",
        borderRight: "1px solid var(--border)",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "color-mix(in srgb, var(--muted) 80%, transparent)",
        color: "var(--foreground)",
      },
      ".cm-activeLine": {
        backgroundColor: "color-mix(in srgb, var(--ring) 4%, transparent)",
      },
      "&.cm-focused .cm-cursor": {
        borderLeftColor: "var(--foreground)",
      },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
        backgroundColor: "color-mix(in srgb, var(--ring) 25%, transparent)",
      },
    },
    { dark: isDark },
  );
