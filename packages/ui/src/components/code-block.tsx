import tw from "@styled-cva/react";
import { useTheme } from "next-themes";
import type React from "react";
import { useEffect, useState } from "react";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { cn } from "../lib/utils";
import { useColorMode } from "../themes/theming/dashboard-theme-provider";

const CodeBlock = tw.div`
  not-prose flex w-full flex-col overflow-clip border
  border-border/60 bg-card text-card-foreground rounded-xl
`;

export type CodeBlockCodeProps = {
  code: string;
  language?: string;
  theme?: string;
  className?: string;
} & React.HTMLProps<HTMLDivElement>;

const DASHBOARD_THEME_TO_SHIKI_THEME: Record<string, string> = {
  renkon: "github-dark-default",
  kuro: "github-dark-default",
  moss: "github-dark-default",
  bizen: "github-dark-default",
  recall: "github-dark-default",
  catppuccin: "catppuccin-mocha",
  dracula: "dracula",
  bamboo: "github-dark-default",
  solarized: "solarized-dark",
  "tokyo-night": "tokyo-night",
};

const highlighterPromise = createHighlighterCore({
  themes: [
    import("shiki/dist/themes/github-dark-default.mjs"),
    import("shiki/dist/themes/catppuccin-mocha.mjs"),
    import("shiki/dist/themes/dracula.mjs"),
    import("shiki/dist/themes/nord.mjs"),
    import("shiki/dist/themes/solarized-dark.mjs"),
    import("shiki/dist/themes/solarized-light.mjs"),
    import("shiki/dist/themes/tokyo-night.mjs"),
  ],
  langs: [
    import("shiki/dist/langs/bash.mjs"),
    import("shiki/dist/langs/css.mjs"),
    import("shiki/dist/langs/go.mjs"),
    import("shiki/dist/langs/html.mjs"),
    import("shiki/dist/langs/javascript.mjs"),
    import("shiki/dist/langs/json.mjs"),
    import("shiki/dist/langs/jsx.mjs"),
    import("shiki/dist/langs/markdown.mjs"),
    import("shiki/dist/langs/python.mjs"),
    import("shiki/dist/langs/rust.mjs"),
    import("shiki/dist/langs/sql.mjs"),
    import("shiki/dist/langs/tsx.mjs"),
    import("shiki/dist/langs/typescript.mjs"),
    import("shiki/dist/langs/yaml.mjs"),
  ],
  engine: createJavaScriptRegexEngine(),
});

const resolveShikiTheme = (
  family: string | undefined,
  colorMode: "dark" | "light",
): string => {
  if (!family) return "github-dark-default";
  if (family === "solarized") {
    return colorMode === "light" ? "solarized-light" : "solarized-dark";
  }
  return DASHBOARD_THEME_TO_SHIKI_THEME[family] ?? "github-dark-default";
};

function CodeBlockCode({
  code,
  language = "tsx",
  theme,
  className,
  ...props
}: CodeBlockCodeProps) {
  const { theme: dashboardTheme } = useTheme();
  const { effectiveColorMode } = useColorMode();
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
  const resolvedTheme =
    theme ?? resolveShikiTheme(dashboardTheme, effectiveColorMode);

  useEffect(() => {
    async function highlight() {
      if (!code) {
        setHighlightedHtml("<pre><code></code></pre>");
        return;
      }

      const highlighter = await highlighterPromise;
      const loadedLanguages = highlighter.getLoadedLanguages();
      const resolvedLanguage = loadedLanguages.includes(language)
        ? language
        : "text";
      const html = highlighter.codeToHtml(code, {
        lang: resolvedLanguage,
        theme: resolvedTheme,
      });
      setHighlightedHtml(html);
    }
    highlight();
  }, [code, language, resolvedTheme]);

  const classNames = cn(
    "w-full overflow-x-auto text-[13px]",
    [
      "[&>pre]:m-0 [&>pre]:min-w-full [&>pre]:w-max [&>pre]:px-4",
      "[&>pre]:py-4",
    ],
    className,
  );

  return highlightedHtml ? (
    <div
      className={classNames}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: Shiki output is sanitized HTML for syntax highlighting
      dangerouslySetInnerHTML={{ __html: highlightedHtml }}
      {...props}
    />
  ) : (
    <div className={classNames} {...props}>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

const CodeBlockGroup = tw.div`flex items-center justify-between`;

export { CodeBlock, CodeBlockCode, CodeBlockGroup };
