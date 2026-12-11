# `@renkonos/ui`

Shared RenkonOS design system: shadcn primitives, brand, markdown/charts, and Japandi themes.

## Tailwind v4 (multi-app)

This package does **not** own `@import "tailwindcss"`. Each app does, then pulls the shared preset and registers sources.

Canonical entry (copy for new apps under `apps/*`):

```css
@import "tailwindcss";
@import "@renkonos/ui/preset.css";

@plugin "@tailwindcss/typography";

@source "../**/*.{ts,tsx}";
@source "../../../packages/ui/src/**/*.{ts,tsx}";
```

| Export | Role |
|--------|------|
| `@renkonos/ui/preset.css` | `tw-animate` + shadcn base + `theme.css` |
| `@renkonos/ui/theme.css` | Fonts, theme ramps, `@theme`, shared utilities |
| `@renkonos/ui/styles.css` | Alias → `preset.css` (deprecated) |

`@source` on `packages/ui` is required: workspace packages resolve through `node_modules`, which Tailwind skips by default.

## Scripts

- `bun run themes:emit` — regenerate `src/themes/*.css` from palettes
- `bun run themes:a11y` — WCAG contrast audit (also via root `bun run themes:a11y`)
