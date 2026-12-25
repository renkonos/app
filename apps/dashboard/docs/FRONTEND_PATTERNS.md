# Dashboard frontend patterns

Design and component-craft rules for the RenkonOS dashboard app. Follow these so the UI stays consistent, accessible, and maintainable.

> **Design soul & tokens:** [`DESIGN.md`](../../../DESIGN.md) at repo root (agent-oriented design system spec). This file is the implementation companion.

---

## 1. Design system

### 1.1 Aesthetic: memory console

The dashboard uses a **memory console** direction: calm, archival, instrument-panel — like a catalog or flight recorder, not sci-fi chrome.

- Avoid glow effects, pulsing marketing placeholders, and hype copy (“vault”, “topology”, “neural”).
- Prefer plain operational language and honest empty states.
- Use **one** accent family (warm stone primary matching the Japandi mark) plus semantic tokens for healthy (quiet sage) and in-progress (amber).

### 1.2 Theme and color

- **Appearance model:** Palette **family** × **color mode** (not compound theme ids). `data-theme="<family>"` on `<html>` plus `.dark` / light (`:not(.dark)`) for mode. Families with dual ramps: `renkon`, `kuro`, `moss`, `bizen`, `solarized`. Others are dark-only (Light control disabled; mode preference is ignored until a light ramp exists).
- **Persistence:** `renkonos-dashboard-theme` (family), `renkonos-color-mode` (`dark` \| `light`). Legacy `solarized-dark` / `solarized-light` migrate to family `solarized` + mode.
- **Sources:** OKLCH ramps in `packages/ui/src/themes/theming/palettes/`; shared token mapping in `build-palette.ts`. CSS under `packages/ui/src/themes/*.css` is **generated** (`bun run themes:emit`). Change under **Settings → Appearance** (or the header theme picker).
- **Color space:** OKLCH only. Each ramp keeps a fixed hue; lightness steps follow a shared scale; chroma is tuned per family (neutrals grow slightly toward lighter steps; accents peak near mid-lightness).
- **Primary accent:** Warm stone (hue ~70) — logo mark color. Used for primary actions and links. Sage stays on `--status-healthy` only.
- **Semantic tokens:**
  - `--status-healthy` — online / success (sage)
  - `--status-active` — in-progress work (amber); use for extraction/ingestion emphasis
  - `--destructive` — errors / offline
- **Semantic usage:** Prefer CSS variables (`--primary`, `--destructive`, `--muted-foreground`, `--border`, etc.) over raw Tailwind color names.

### 1.3 Typography

- **Sans:** `"IBM Plex Sans", system-ui, sans-serif` — body and UI (`--font-sans`).
- **Mono:** `"JetBrains Mono", ui-monospace, monospace` — code, IDs, and chrome labels (`--font-mono`).
- **Display:** `"Zen Old Mincho", "Newsreader", Georgia, "Times New Roman", serif` — headings and feature copy (`--font-display`). Apply via `font-display`; headings inherit it via the base layer.
- **Weights:** Use `font-medium` for labels and emphasis; avoid inventing new weights outside the design tokens.
- **Fonts load once**, through the `GOOGLE_FONTS_STYLESHEET_HREF` link in `__root.tsx` (`packages/ui/src/styles/fonts.ts`). `theme.css` only names the stacks, so a new font needs a change in both files.

### 1.4 Product language

- **Product name:** RenkonOS.
- **Wordmark (titles / lockups):** Use `BrandWordmark` — Japandi duotone: stem in `text-foreground`, `OS` in `text-muted-foreground`. Not for mono chrome labels or body copy.
- **Tagline (chrome only):** “Memory console.”
- **App mark:** `RenkonLogo` — lotus-root cross-section (`renkon-logo.tsx`). Page and panel loading states use `RenkonSpinner` (`$animate="loop"`); inline ones (buttons, fields, badges) use `Spinner`, not a hand-made `Loader2`.
- **Isolation concept:** “Workspace” (not “profile” in user-facing copy). Backend/profile IDs can stay technical; UI labels say “Workspace” and “Switch workspace” where appropriate.
- **Copy tone:** Short, operational (“Open graph”, “Index summary”, “Recent activity”) — not marketing.

### 1.5 Layout and chrome

- **Scrollbars:** Custom, theme-aware (see `@renkonos/ui/theme.css`). Thin (`6px`), using `--border` for the thumb (`--muted-foreground` on hover).
- **Shell chrome datum:** `SidebarHeader` and `AppHeader` share an `h-12` (`3rem`) horizontal hairline across the sidebar seam, and `AppHeader`, `AppActivityBar`, and the bottom `StatusBar` (`h-7`) share `--sidebar` ground around the `--background` workspace canvas.
- **Sidebar & position language:** Expanded rail uses `px-4` and collapsed icon rail is `3rem` (`size-12`), so 20px icons never shift horizontally across collapse/expand. Active nav items carry a flush 3px `--maple-seal` leading edge (`ActivityItem`) and `aria-current="page"`. `NAV_ITEMS` in `~/layout/shell/nav-items.ts` is the single source of truth shared by `AppActivityBar`, `CommandMenu`, and `AppHeader` breadcrumbs.
- **Workspace & status ownership:** `WorkspaceSwitcher` lives once in `AppHeader` (right cell); route orientation lives in the `AppHeader` breadcrumb trail; runtime service health and build SHA live in the bottom `StatusBar`.
- **Home page:** Two-column instrument panel — activity feed as the primary column, a narrower rail (index summary → graph → services) beside it, collapsing to a single column in the same order below `xl` (1280px). Index summary and services render as ledger row-lists, not stat tiles.

### 1.6 Utilities

- `slate-grain` — fine fractal noise for app chrome.
- `ardosia-slab` (+ planes / flecks / grit / rake / veins / shade / tile) — heavy granite/slate stack for auth shells.
- `console-grid` — subtle dot grid for graph canvas backgrounds only.
- `surface-panel`, `surface-subtle`, `surface-overlay`, `glass` — layered surfaces; no `cyber-glow` or glow shadows.
- `surface-panel` on a `Card` zeros vertical padding (`py-0`); the card header gets `pt-6` via CSS so titles are not flush to the top edge.

---

## 2. Component craft rules

### 2.1 Shadcn UI as the primitive layer

- **Stack:** shadcn/ui on **Base UI** (Vega style). Config: `packages/ui/components.json` → `"style": "base-vega"`.
- **Location:** Shared primitives live in `@renkonos/ui` (`packages/ui/src/components/ui/`, brand, markdown, charts, themes). Import from `@renkonos/ui` (e.g. `Button`, `Card`, `DropdownMenu`, `Badge`, `Input`).
- **Do not modify core shadcn components** in `packages/ui/src/components/ui/`. Treat them as an upstream layer: upgrade and replace from the registry without app-specific edits (no new variants, no one-off classes in the primitive).
- **Tailwind ownership:** Each app owns `@import "tailwindcss"` + `@source` (see `apps/dashboard/src/styles.css`). `@renkonos/ui` ships `preset.css` / `theme.css` only — no Tailwind entry, no `@source`. Apps must `@source` both their tree and `packages/ui/src`; workspace packages resolve through `node_modules`, which Tailwind skips by default. Without the ui `@source`, classes used only in `@renkonos/ui` (e.g. sidebar width) never emit and the layout collapses. New Tailwind apps: copy the dashboard entry shape (documented in `packages/ui/README.md`).

### 2.2 Wrappers and app-specific components

- **Placement:** App-specific or variant-rich components live in the dashboard (`~/components/…`, `~/layout/…`), not in `@renkonos/ui` primitives. Shared brand/status helpers (`StatusBadge`, `BrandWordmark`, `RenkonLogo`) come from `@renkonos/ui`.
- **Variant-heavy or CVA-based UI:** Use **@styled-cva/react** for a styled-components-like, CVA-based API. Variant props are prefixed with `$` (e.g. `$status`, `$variant`).
- **Example:** Status badges (online/offline) are `StatusBadge` from `@renkonos/ui` using `tw.span(base, { variants })` and `$status: { online, offline }`, not by adding a `success` variant to the shadcn Badge.
- **Lint:** Root `biome.json` loads every `@styled-cva/biome-plugin` rule. Six rules format class strings and fix them on `bun run lint:fix`. Two rules only report: `prefer-cva-variants` (a `className` that picks classes by state: use a `$` variant) and `no-class-interpolation` (a class string built with `${…}` or `+`: use a class array, or `cn()` to join a shared constant with extra classes).
- **Tailwind IntelliSense:** `.vscode/settings.json` `classRegex` covers `tw.tag\`…\``, `tw(Component)\`…\``, `tw.tag(base, { variants })` (and deprecated `tw.tag.cva`), standalone `cva()`, and `cn()`. Uses double-quoted class strings (matches shadcn arbitrary props like `[class*='size-']`).
- **Composition:** Wrappers can render shadcn primitives (e.g. Shell uses `Button`, `DropdownMenu`) and pass through props or use the `render` prop where the primitive supports it.

### 2.3 Base UI patterns (not Radix)

- **Triggers and composition:** Base UI uses a **`render` prop**, not `asChild`. Example: `<DropdownMenuTrigger render={<Button ... />} />` so the button is the actual trigger element and receives behavior from the trigger.
- **Menu items as links:** For items that navigate, use **`render`** so the link is the single interactive element: `<DropdownMenuItem render={<Link to={path} search={...}>{label}</Link>} />`. Do not wrap a menu item in a link (no nested interactive elements).
- **ARIA:** Use `aria-haspopup="menu"` for menu triggers, not `listbox`. Rely on default `menuitem` semantics for items; avoid overriding with `role="option"` or listbox semantics unless the control is truly a listbox.
- **Item handlers:** Base UI `Menu.Item` uses `onClick`, not Radix `onSelect`. `CommandItem` (cmdk) still uses `onSelect`.

### 2.4 Buttons and links

- **Actions that look like buttons:** Use shadcn `Button` with the appropriate variant (`default`, `outline`, `ghost`, `link`, etc.). When the trigger must be another element (e.g. a Link), use the primitive’s `render` prop so the Link receives the button behavior.
- **Inline links (e.g. “View all X”):** Use `Button variant="link"` with `render={<Link ...>}` so focus and hover match the design system. Prefer this over raw `<Link className="...">` for link-styled actions.

### 2.5 Cards and content

- **Sections:** Use shadcn `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent` for content blocks. Keep a single, consistent empty-state pattern (dashed border, short copy) inside cards when there’s no data.
- **Lists:** Use semantic lists (`ul`/`li`) with `divide-y` and `border`; optional hover state (`hover:bg-muted/50`). No need for a custom “list item” component unless it becomes a reusable pattern.

### 2.6 Icons

- **Library:** product nouns come from `@renkonos/ui` (`renkon-icons.ts`), plain actions from `lucide-react`; see `DESIGN.md` §6 D. Use a consistent size (e.g. `size={18}` in nav, `size-4`/`size-5` in cards) and `aria-hidden` for decorative icons.
- **Nav:** Distinct icons per area (e.g. `EntitiesIcon`, `GraphIcon`) — avoid duplicate icons for different routes.

---

## 3. Data and routing patterns

### 3.1 TanStack Start server functions

- **API shape:** Use a single **`data`** payload and **`.inputValidator()`** so the handler receives `{ data }` and stays type-safe across the network.
- **Pattern:**  
  `createServerFn({ method: "GET" }).inputValidator((data: { profileId: string }) => data).handler(async ({ data }) => { ... })`
- **Call site:** Always pass an object: `getStats({ data: { profileId: profile } })`, not `getStats(profile)`.
- **List responses:** Handlers return `T[]`, but the client wire may deserialize as `undefined`. Normalize once at **loader** or **`queryFn`** boundaries with `fetchServerList` / `fetchServerPaginated` from `~/server/response.ts`. Wire shapes are `ServerListWire<T>`; after normalization, loader types and props use plain `T[]`.
- **Object responses:** Same wire quirk for single payloads — use `fetchServerValue(call, fallback)` at the loader (e.g. graph data). Do not cast in leaf UI.
- **React Query:** `query.data ?? []` while a query is pending is fine — that is query state, not the server-fn wire. The `queryFn` itself should still use `fetchServerList` when it calls a list server fn.
- **Placement:** Server-only logic and DB access live in server functions (e.g. `~/lib/server.ts`); route files can define route-scoped server functions (e.g. `getStats`, `listArtifacts`) or import shared ones from `~/lib/server.ts`.

### 3.2 Component state

- **Default:** `useState`. Keep server data in TanStack Query.
- **Forms with top-level fields:** Use `defineFormContainer` from `@re-reduced/form/react`. Pass a Zod schema directly as a validator. Examples: `features/web-ingestion/ingestion-form-container.ts` (Zod) and `batch-form-container.ts` (extra state and actions). Test them with `createFormStore` and no renderer.
- **Submit validation:** `submit()` runs only the `onSubmit` validators. When a component owns the submit, call `validateForm()`, which runs every phase, and then read `$derived.isValid`.
- **Forms with nested paths:** Keep TanStack Form (for example `inference.ollama.host` in settings). `@re-reduced/form` addresses top-level keys only.
- **Reading:** Pass the store to children. Each component subscribes with `useField(store, name)`, or destructures the keys it renders from `useStoreValues(store)`. Do not pass the `useStoreValues` result to a child, because the read is tracked for the component that called the hook. Event handlers use `store.get(key)`.
- **Lint:** `@re-reduced/biome-plugin` (`no-unstable-selector`) flags a `useSelect` selector that returns a new object or array.
- **Text that depends on the reader:** Dates and numbers need the reader's locale, time zone and clock. Get them from `useViewer()` and pass them to the formatter (`~/lib/dates`). The default locale, the default time zone and `Date.now()` differ between the server and the browser, and that breaks hydration. Put `suppressHydrationWarning` on the element that holds the text, because Bun and the browser can spell the same date differently (`Sep` / `Sept`). For a browser feature check in render, use `useHydrated()`.
- **Sort order:** Sort a list that the server renders with `compareNames` (`~/lib/compare-names`), not with `localeCompare`. The server and the browser can sort the same names differently, also with a fixed locale, and that breaks hydration.

### 3.3 TanStack Router: search params and loaders

- **Validated search:** Use **`validateSearch`** to parse and default query params.
- **Loader deps:** Use **`loaderDeps({ search })`** to derive values from validated search. The loader then receives **`deps`** with the correct type; do not rely on `search` on the loader context type, which may be incomplete.
- **Pattern:**  
  `loaderDeps: ({ search }) => ({ q: search.q ?? "" })`  
  `loader: async ({ deps }) => { const q = deps.q; ... }`

### 3.4 Route structure

- **Workspace scope:** Workspace id is a **path param**, not search: routes live under `/w/$workspaceId` and pass `workspaceId` into the Shell and into server function calls. The older `?profile=` search param is gone — see `src/lib/resolve-active-workspace.ts` for the fallback chain used by the legacy redirect shims and by `/w/$workspaceId` when a URL carries an unknown id.
- **File layout:** Prefer directories over flat dotted names for nested trees — `routes/w/$workspaceId/artifacts/$artifactId.tsx`, `routes/api/chat/stream.ts`. Layout segments use `route.tsx` inside the folder. Thin route modules; page UI lives in `~/features/<domain>/`.

### 3.5 Server functions

A server function is an RPC endpoint reachable on its own, independently of the route that renders the calling UI. The root route's `beforeLoad` redirect is route UX, **not** the data boundary — each server function carries its own guard.

- **Always chain middleware.** Every server function reads `createServerFn(…).middleware([authMiddleware])`, with `authMiddleware` from `~/server/middleware/session`. It throws `redirect({ to: "/login" })` for an anonymous caller and types `context.user` as non-null in the handler.
- **`sessionMiddleware`** is the pre-login exception, used by `getAuthStatus` and `getBuildInfo` — the two calls that must answer before anyone is signed in. `context.user` is nullable there. A third caller should need a reason in review.
- **Do not wrap `createServerFn` in a factory.** Start's compiler matches it *syntactically* to split server code out of the client bundle; behind a helper it stops recognising the call and server-only imports leak into the browser build.
- **Session context is free:** `sessionMiddleware` is also registered globally in `src/start.ts` (`createStart({ functionMiddleware })`), so it resolves the better-auth session once per call. Naming it in a chain costs nothing — `flattenMiddlewares` dedupes on identity. Read `context.user` rather than calling `getSession` again.
- **`src/start.ts` opts out of automatic CSRF.** Start installs `createCsrfMiddleware` for server functions *only* while no start file exists. Ours defines one, so it registers CSRF explicitly in `requestMiddleware`. Do not remove that.
- **Enforced by `bun run check:server-fns`** (`scripts/check-server-fn-middleware.ts`, part of `bun run qa`): it fails on any `createServerFn(…)` whose next chained call is not `.middleware(`.
- **Raw API routes** (`src/routes/api/**`) are outside this pipeline and must call `getSessionUserId` from `~/server/require-session` themselves, first thing in the handler.
- **Authentication ≠ authorization.** A signed-in user can still pass any `workspaceId`; workspace membership does not exist yet (issue #278). `authMiddleware` is the seam where it lands when it does.

---

## 4. Accessibility and UX

- **Focus:** Use visible focus rings (`focus-visible:ring-2`, `focus-visible:ring-ring`, etc.) on interactive elements; respect `--ring` and `--sidebar-ring` from the theme.
- **Touch targets:** Prefer at least `min-h-[44px]` for nav items and primary controls.
- **Labels:** Use `aria-label` on icon-only or ambiguous controls (e.g. “Switch workspace”, “RenkonOS home”). Use `aria-labelledby` / `aria-label` on sections where it helps.
- **Empty states:** Provide a short, actionable message (e.g. “Use MCP tools or the ingestion pipeline to add artifacts”) instead of only “No data.”

---

## 5. Tooling and quality

- **Linting/formatting:** Biome (repo root `biome.json`), including `@styled-cva/biome-plugin` grit rules. Dashboard `dist` and IDE config (e.g. `.cursor`, `.vscode`) are ignored via `files.includes` so Biome doesn’t touch build output or editor config.
- **Router:** TanStack Router with file-based routes. Regenerate route tree after adding/removing routes: `bun run generate` (or `just gen`). `tsr.config.json` carries the TanStack Start `Register` footer so the CLI and the Vite plugin emit byte-identical output — keep it in sync if `router.tsx`/`start.ts` move.
- **Scripts:** Prefer Bun: `bun run dev`, `bun run build`, `bun run lint`, etc., per repo [AGENTS.md](../../../AGENTS.md).

---

## 6. Quick reference

| Concern              | Rule |
|----------------------|------|
| Aesthetic            | Memory console — archival, plain copy, no glow/pulse marketing. |
| Theme                | Dark by default; OKLCH; warm stone primary; sage only for `--status-healthy`; amber `--status-active`. |
| Typography           | IBM Plex Sans (UI), JetBrains Mono (code/chrome), Zen Old Mincho with Newsreader as fallback (display). |
| shadcn components    | Don’t edit `packages/ui/src/components/ui/`. App wrappers stay in dashboard; import primitives from `@renkonos/ui`. |
| New variants / CVA   | Use `@styled-cva/react` (`tw.tag(base, config)`); `$`-prefixed variant props. Biome plugin enforces `tw\`…\`` hygiene. |
| Dropdowns (Base UI)  | `render` prop for trigger and link items; no `asChild`. |
| Server functions     | `.inputValidator()` + `{ data }`; call with `{ data: { ... } }`. |
| Loaders              | `loaderDeps({ search })` → `loader({ deps })`; don’t rely on `search` on loader context. |
| Home layout          | Two-column: activity feed (primary) + index summary/graph/services rail; single column below `xl`. |
