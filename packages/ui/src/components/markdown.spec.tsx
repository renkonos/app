import { describe, expect, it } from "bun:test";
import { renderToString } from "react-dom/server";
import { DashboardThemeProvider } from "../themes/theming/dashboard-theme-provider";
import { Markdown } from "./markdown";

const render = (source: string) =>
  renderToString(
    <DashboardThemeProvider>
      <Markdown>{source}</Markdown>
    </DashboardThemeProvider>,
  );

describe("Markdown code", () => {
  it("keeps inline code inline when it wraps over two lines", () => {
    const html = render("Run `bun run\nqa` before a commit.");
    expect(html).toMatch(/<p>Run <code[^>]*>bun run qa<\/code> before/);
    expect(html).not.toContain("<pre");
  });

  it("draws a one-line indented block as a block", () => {
    const html = render("Install:\n\n    bun install\n");
    expect(html).toContain("<pre");
    expect(html).toContain("bun install");
  });

  it("draws a fence as a block, also inside a list item", () => {
    const html = render("- step\n\n  ```bash\n  bun install\n  ```\n");
    expect(html).toContain("<pre");
    expect(html).not.toMatch(/<p>(?:(?!<\/p>).)*<(?:pre|div)/s);
  });
});
