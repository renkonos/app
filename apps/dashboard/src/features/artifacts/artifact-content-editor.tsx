import type { Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { useColorMode } from "@renkonos/ui";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useState } from "react";
import {
  editorThemeFor,
  languageExtensionFor,
} from "./artifact-content-editor-extensions";

type ArtifactContentEditorProps = {
  value: string;
  onChange: (next: string) => void;
  /** Resolved language id (see `~/lib/code-language.ts`), or null for plain text. */
  language: string | null;
  disabled?: boolean;
  onSave: () => void;
  onCancel: () => void;
};

/** Matches the `aria-label` the plain `Textarea` this replaces already carried. */
const ariaLabelExtension = EditorView.contentAttributes.of({
  "aria-label": "Artifact content",
});

/**
 * CM6 wrapper for the artifact content editor. Line numbers, bracket
 * matching, and search-in-editor (`Ctrl/Cmd+F`) come from CM6's
 * `basicSetup` for free; token colors come from CM6's own light/dark
 * theme presets (deliberately not unified with the shiki-highlighted read
 * view — see the scope doc's "Prior art" section). `editorThemeFor` layers
 * renkonos's own CSS custom properties on top for structural chrome
 * (background, gutters, cursor, selection) so every dashboard theme family
 * gets a matching editor without a per-family mapping table.
 *
 * Default export so the detail route can `React.lazy` it, matching
 * `ArtifactPdfView` — CM6's core is light, but no reason to ship it on
 * every route that doesn't render the detail page's editor.
 */
export default function ArtifactContentEditor({
  value,
  onChange,
  language,
  disabled,
  onSave,
  onCancel,
}: ArtifactContentEditorProps) {
  const { effectiveColorMode } = useColorMode();
  const isDark = effectiveColorMode === "dark";

  // Dynamic import (see `languageExtensionFor`) so switching artifacts only
  // fetches the one grammar each needs. Guarded against a stale response
  // landing after `language` has already changed again.
  const [languageExt, setLanguageExt] = useState<Extension[]>([]);
  useEffect(() => {
    let cancelled = false;
    languageExtensionFor(language).then((ext) => {
      if (!cancelled) setLanguageExt(ext);
    });
    return () => {
      cancelled = true;
    };
  }, [language]);

  const extensions = useMemo<Extension[]>(
    () => [
      ...languageExt,
      EditorView.lineWrapping,
      ariaLabelExtension,
      editorThemeFor(isDark),
      keymap.of([
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            onSave();
            return true;
          },
        },
        {
          key: "Escape",
          preventDefault: true,
          run: () => {
            onCancel();
            return true;
          },
        },
      ]),
    ],
    [languageExt, isDark, onSave, onCancel],
  );

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      editable={!disabled}
      theme={isDark ? "dark" : "light"}
      className="min-h-80 max-h-125 overflow-auto rounded-md border border-border/60 [&_.cm-editor]:h-full"
    />
  );
}
