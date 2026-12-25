---
version: 1.0.0
name: RenkonOS — Knowledge & Memory Console
description: >
  Design system for RenkonOS dashboard and agent-generated UI.
  Inspired by Japandi aesthetics (Wabi-Sabi, Sumi-e ink, raked sand, shizukesa)
  combining Japanese minimalism with Scandinavian functionalism.
  Normative runtime tokens are OKLCH CSS variables with dual Light and Dark variants.
colors:
  dark:
    background: "#1c1b19"
    foreground: "#dedad3"
    card: "#262521"
    cardForeground: "#dedad3"
    primary: "#d4d0c8"
    primaryForeground: "#1c1b19"
    secondary: "#302f2b"
    secondaryForeground: "#c9c5bc"
    muted: "#383733"
    mutedForeground: "#949086"
    accent: "#43413c"
    accentForeground: "#dedad3"
    destructive: "#c47665"
    destructiveForeground: "#1c1b19"
    mapleSeal: "#b85a4b"
    statusHealthy: "#7f9a84"
    statusActive: "#d4bf7a"
    border: "#524f48"
    sidebar: "#141310"
  light:
    background: "#f4f2ec"
    foreground: "#2a2824"
    card: "#ffffff"
    cardForeground: "#2a2824"
    primary: "#2e2c28"
    primaryForeground: "#f4f2ec"
    secondary: "#eae7df"
    secondaryForeground: "#363430"
    muted: "#e3dfd3"
    mutedForeground: "#6b675d"
    accent: "#ebe7dc"
    accentForeground: "#2a2824"
    destructive: "#b34d3b"
    destructiveForeground: "#ffffff"
    mapleSeal: "#a64232"
    statusHealthy: "#4a6b52"
    statusActive: "#a68d3f"
    border: "#d9d4c7"
    sidebar: "#edeae1"
typography:
  displayPage:
    fontFamily: Zen Old Mincho, Newsreader, Georgia, serif
    fontSize: 36px
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: -0.02em
  body:
    fontFamily: IBM Plex Sans, system-ui, sans-serif
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  labelCaps:
    fontFamily: JetBrains Mono, monospace
    fontSize: 11px
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: 0.12em
rounded:
  sm: 2px
  md: 4px
  lg: 6px
  xl: 10px
  full: 9999px
spacing:
  pageSection: 32px
  cardGap: 24px
  fieldGap: 16px
  tightGap: 8px
  navItemMinHeight: 44px
---

# RenkonOS — Design System & Visual Identity

> **For AI Agents & Engineers:** This file defines the **visual identity and appearance layer** for RenkonOS.
> Pair it with [`AGENTS.md`](AGENTS.md) (behavior, architecture, rules) and
> [`apps/dashboard/docs/FRONTEND_PATTERNS.md`](apps/dashboard/docs/FRONTEND_PATTERNS.md) (implementation recipes).
>
> Format follows the [DESIGN.md spec](https://github.com/google-labs-code/design.md).
> Tokens are implemented as **OKLCH CSS variables** supporting both **Light** and **Dark** themes in
> [`packages/ui/src/themes/`](packages/ui/src/themes/) (source of truth: [`packages/ui/src/themes/theming/palettes/`](packages/ui/src/themes/theming/palettes/)).

---

## 1. Design Soul: Japandi & Shizukesa (静寂)

RenkonOS is an **operating system for AI memory & knowledge graphs** — not a flashy marketing site, and not a generic SaaS template.

The design core draws from **Japandi** (Japanese *wabi-sabi* + Scandinavian functionalism) centered around the principle of **Shizukesa (静寂)** — tranquility, serene focus, and quiet operational clarity.

Like a raked sand garden (*karesansui*), a Sumi ink drawing, or a catalog desk in a quiet archive, the interface feels **tactile, unpretentious, disciplined, and deeply grounded**.

```
    Japandi & Stoic Design Foundation
    ┌────────────────────────────────────────────────────────┐
    │  Wabi-Sabi Aesthetics   │  Scandinavian Functionality  │
    ├─────────────────────────┼──────────────────────────────┤
    │  • Sumi Ink & Sand      │  • Precise Spatial Grid      │
    │  • Maple Seal Accent    │  • Clear Semantic Hierarchy  │
    │  • Zen Old Mincho Serif │  • High Information Density  │
    │  • Tactile Washi Depth  │  • Accessible Contrast       │
    └─────────────────────────┴──────────────────────────────┘
```

### Core Design Principles

| Attribute | Direction |
| :--- | :--- |
| **Mood** | Quiet confidence, serene focus (*Shizukesa*), operational clarity |
| **Density** | Informative but breathable; signal over decoration; generous spatial grid |
| **Tactility** | Washi paper textures, warm stone backgrounds, soft tactile borders |
| **Motion** | Restrained & staggered — soft fades and micro-opacity shifts; zero bounce or slide-in theatrics |
| **Accent Discipline** | Warm stone primary (logo mark) + vermilion maple seal for rare emphasis; sage reserved for healthy status only |
| **Anti-Patterns** | Neon glow halos, generic AI purple-blue gradients, bubbly rounded cards, noisy glassmorphism overlays, saturated sage chrome |

**Product Voice:** RenkonOS. Tagline: **“Self-hosted memory for AI agents, with sources.”** (`TAGLINE` in `apps/www/src/content/cta.ts`)  
**Wordmark:** Duotone lockup — **Renkon** in foreground, **OS** in muted foreground (`BrandWordmark` from `@renkonos/ui`).  
**User-Facing Isolation Concept:** **Workspace** (not “profile” or “account”).  
**App Mark:** Stylized *renkon* (lotus root) cross-section — monoline outer ring + center + hex of six holes.  
**Figures:** Monoline, one weight (`.monoline` in `apps/www/src/styles/global.css`, 1px on screen at any size), ink colors only. Maple seal in a figure marks one thing: the fact being recalled. The painted lotus root in the site hero is the only image that is not a line drawing.

---

## 2. Color System: Dual Light & Dark Variants

The palette uses **OKLCH** end-to-end for perceptually uniform lightness and chroma. Both **Light** and **Dark** variants are native first-class citizens.

### Default Theme: `renkon` (Archival Sand & Sumi Ink)

* **Dark Variant (`renkon-dark`):** Charcoal slate ground (`#1c1b19`), warm stone mark primary (`#d4d0c8`), quiet sage for healthy status only, vermilion maple seal for rare emphasis.
* **Light Variant (`renkon-light`):** Cool washi / bone paper (`#f4f2ec`), deep ink primary (`#2e2c28`), forest sage for healthy status.

```
                              DEFAULT THEME: `renkon`
    ┌───────────────────────────────────────┬───────────────────────────────────────┐
    │            DARK VARIANT               │            LIGHT VARIANT              │
    ├───────────────────────────────────────┼───────────────────────────────────────┤
│ Background: #1c1b19 (Charcoal Slate)   │ Background: #f4f2ec (Washi / Bone)     │
│ Card:       #262521 (Dark Stone)      │ Card:       #ffffff (Pure White)      │
│ Primary:    #d4d0c8 (Warm Stone Mark) │ Primary:    #2e2c28 (Deep Ink)        │
│ Accent:     #b85a4b (Maple Red Seal)  │ Accent:     #a64232 (Vermilion Seal)  │
│ Foreground: #dedad3 (Warm Off-White)  │ Foreground: #2a2824 (Deep Sumi Ink)   │
    └───────────────────────────────────────┴───────────────────────────────────────┘
```

### Semantic Token Mapping

All components MUST consume semantic CSS variables rather than hardcoded tailwind colors:

```css
/* Dark Theme Tokens */
.dark {
  --background: oklch(0.16 0.008 70);         /* Charcoal slate */
  --foreground: oklch(0.88 0.011 70);         /* Warm stone text */
  --card: oklch(0.20 0.008 70);               /* Dark stone card */
  --card-foreground: oklch(0.88 0.011 70);
  --primary: oklch(0.84 0.04 70);             /* Warm stone mark */
  --primary-foreground: oklch(0.12 0.008 70);
  --secondary: oklch(0.24 0.008 70);
  --secondary-foreground: oklch(0.84 0.011 70);
  --muted: oklch(0.28 0.008 70);
  --muted-foreground: oklch(0.62 0.009 70);
  --accent: oklch(0.33 0.008 70);
  --accent-foreground: oklch(0.88 0.011 70);
  --destructive: oklch(0.58 0.14 32);         /* Warm clay red */
  --border: oklch(0.40 0.008 70 / 0.6);
  --sidebar: oklch(0.12 0.008 70);
  
  /* Custom Japandi Brand Tokens */
  --maple-seal: oklch(0.55 0.15 32);         /* Vermilion Hanko Stamp */
  --status-healthy: oklch(0.66 0.04 145);    /* Quiet sage */
  --status-active: oklch(0.76 0.09 85);       /* Warm amber */
}

/* Light Theme Tokens */
.light, :root:not(.dark) {
  --background: oklch(0.96 0.01 72);          /* Cool washi / bone */
  --foreground: oklch(0.20 0.01 72);          /* Deep sumi ink */
  --card: oklch(1.00 0.000 0);                /* Crisp card white */
  --card-foreground: oklch(0.20 0.01 72);
  --primary: oklch(0.24 0.04 70);             /* Deep ink */
  --primary-foreground: oklch(0.96 0.01 72);
  --secondary: oklch(0.92 0.012 72);
  --secondary-foreground: oklch(0.28 0.01 72);
  --muted: oklch(0.89 0.012 72);
  --muted-foreground: oklch(0.48 0.012 72);
  --accent: oklch(0.91 0.012 72);
  --accent-foreground: oklch(0.20 0.01 72);
  --destructive: oklch(0.50 0.15 32);
  --border: oklch(0.85 0.01 72 / 0.7);
  --sidebar: oklch(0.94 0.012 72);
  
  /* Custom Japandi Brand Tokens */
  --maple-seal: oklch(0.48 0.16 32);
  --status-healthy: oklch(0.46 0.05 145);
  --status-active: oklch(0.58 0.10 85);
}
```

### Theme Families

Users select a **palette family** and a **color mode** (dark / light / system) in **Settings $\rightarrow$ Appearance** or the header theme picker. DOM: `data-theme="<family>"` + `.dark` (or light via `:not(.dark)`). All 10 families ship dual dark and light OKLCH ramps, grouped into **Signature (Japandi)** and **Classic Editor**.

| Theme ID | Group | Character | Primary Accent | Modes |
| :--- | :--- | :--- | :--- | :--- |
| **`renkon`** *(Default)* | Signature | Japandi slate (charcoal stone & warm mark) | Warm Stone + Maple Seal | Dark + Light |
| **`kuro`** | Signature | Kuro (黒) Blackened Slate & Obsidian | Crisp Titanium / Ink | Dark + Light |
| **`moss`** | Signature | Moss (苔) Japanese Moss Garden | Deep Forest Moss | Dark + Light |
| **`bizen`** | Signature | Bizen Pottery (備前) Warm Terracotta | Warm Bizen Clay | Dark + Light |
| **`bamboo`** | Signature | Bamboo (竹) Stalk & Paper | Sage / Olive Green | Dark + Light |
| **`recall`** | Signature | Memory Console archival paper | Archival Sage | Dark + Light |
| **`catppuccin`** | Classic | Catppuccin Mocha / Latte | Pastel Lavender | Dark + Light |
| **`dracula`** | Classic | Dracula / Alucard | Vibrant Purple | Dark + Light |
| **`solarized`** | Classic | Classic Solarized | Cyan / Blue | Dark + Light |
| **`tokyo-night`** | Classic | Tokyo Night / Day | Electric Indigo | Dark + Light |

---

## 3. Typography System

RenkonOS pairs traditional editorial serif elegance with clean, highly readable modern UI typography and crisp monospace precision.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            TYPOGRAPHY SYSTEM                                │
├───────────────────┬────────────────────────────┬────────────────────────────┤
│ Role              │ Font Family                │ Character / Application    │
├───────────────────┼────────────────────────────┼────────────────────────────┤
│ **Display**       │ `Zen Old Mincho`           │ Editorial serif, quiet     │
│                   │                            │ authority, main titles     │
├───────────────────┼────────────────────────────┼────────────────────────────┤
│ **UI / Body**     │ `IBM Plex Sans`            │ Clean sans-serif, high     │
│                   │                            │ legibility for dashboard   │
├───────────────────┼────────────────────────────┼────────────────────────────┤
│ **Chrome / Code** │ `JetBrains Mono`           │ Monospace micro-labels,    │
│                   │                            │ IDs, timestamps, JSON      │
└───────────────────┴────────────────────────────┴────────────────────────────┘
```

### Font Stack Specification

* **Display (`--font-display`):** `"Zen Old Mincho", "Newsreader", Georgia, "Times New Roman", serif`
* **Sans (`--font-sans`):** `"IBM Plex Sans", system-ui, sans-serif`
* **Mono (`--font-mono`):** `"JetBrains Mono", ui-monospace, monospace`

### Hierarchy & Utility Rules

| Element | Class & Utility Pattern | Description |
| :--- | :--- | :--- |
| **Page Title** | `font-display text-3xl md:text-4xl font-medium tracking-tight` | Rendered via `<PageHeader>` |
| **Section Title** | `font-display text-xl md:text-2xl font-semibold tracking-tight` | Rendered via `<SectionHeader>` |
| **Card Title** | `font-display text-base md:text-lg font-medium` | Built-in to `CardTitle` |
| **Body Content** | `font-sans text-sm text-foreground/90 leading-relaxed` | Standard UI paragraphs |
| **Meta Label** | `font-mono text-[11px] uppercase tracking-widest text-muted-foreground` | Built-in via `<MetaLabel>` |
| **ID Chip / Tag** | `font-mono text-[11px] rounded px-1.5 py-0.5 bg-muted text-muted-foreground` | Built-in via `<IdChip>` |

#### Tracking & Case Rules
1. **UPPERCASE Micro-labels $\rightarrow$ `tracking-widest`** always (creates crisp, architectural alignment).
2. **Display Serif Headings $\rightarrow$ `tracking-tight`** (prevents wide, gappy serif titles).
3. **Body Text $\rightarrow$ Default tracking** (never apply `tracking-tight` to body copy).
4. **Minimum Size:** Never drop below **11px** for mono micro-labels or **12px** (`text-xs`) for UI body text.

---

## 4. Layout & Spatial Composition

RenkonOS enforces a structured, asymmetrical spatial grid with generous breathing room.

```
                            PAGE SHELL STRUCTURE
┌─────────────────────────────────────────────────────────────────────────────┐
│ SidebarHeader (h-12) │ AppHeader (h-12, bg-sidebar: Trail | Controls)      │
├──────────────────────┼──────────────────────────────────────────────────────┤
│ AppActivityBar       │ Max-w-7xl Main Content Canvas (p-6 lg:p-10)          │
│ (w-64 / 3rem icon    │                                                      │
│  rail, maple-seal    │ ┌──────────────────────────────────────────────────┐ │
│  leading edge)       │ │ <PageHeader> Title & Workspace Actions           │ │
│                      │ └──────────────────────────────────────────────────┘ │
│                      │   gap-8                                              │
│                      │ ┌────────────────────────┬─────────────────────────┐ │
│                      │ │ Primary Instrument     │ Secondary Ledger Rail   │ │
│                      │ └────────────────────────┴─────────────────────────┘ │
├──────────────────────┼──────────────────────────────────────────────────────┤
│ Settings + Collapse  │ StatusBar (h-7, bg-sidebar: Services | Build SHA)   │
└──────────────────────┴──────────────────────────────────────────────────────┘
```

### Chat

Chat is the surface where people spend their time, so it gets the least chrome.

* **Column:** the thread and the composer share one 46rem (736px) column.
* **Answer:** 14px at 1.6, sans headings (`.typeset-chat`), with no box, avatar or speaker label. Only the user's own words get a soft fill, at most 80% wide.
* **Work:** a tool call is one 28px line with a verb, its subject and its outcome. Finished work folds into one line; a failure stays named on that line. One line moves at a time.
* **Row text:** work lines, the conversation list and the model picker use 13px, one step below the answer. Pages do not use this size.
* **Approval:** the card shows each field before and after. A change never hides in folded work.
* **Sources:** a numbered chip shows the cited passage on hover. A click opens the source at that passage, highlighted. The numbered titles stand under the answer.
* **Composer:** one surface. What goes into the message is on the left, how it is answered is on the right, and send is the only filled control. Send becomes stop during a run, and Escape does the same.
* **Conversation list:** one line per chat with its title and its age, in dated groups. A chat that waits for approval says so in place of its age.
* **Labels in side panels** are sentence case in the sans face. `<MetaLabel>` stays for field captions on pages.

### Layout Grid & Rhythm

* **Page Container:** `max-w-7xl mx-auto p-6 lg:p-10 space-y-8`
* **Section Gap:** `space-y-8` (32px) between major operational blocks.
* **Card Interior Gap:** `flex flex-col gap-4` or `gap-6` (never use `space-y-*` or `space-x-*`).
* **Instrument Grid:** 
  * Main Instrument Panel + Rail layout: `grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_22rem] gap-8`.
  * Activity & query stream in main column; index metrics, graph state, and service status in the side rail.

---

## 5. Elevation, Tactile Surfaces & Depth

Depth is **tonal and tactile**, never heavy or glossy.

* **Tactile Borders:** Borders are thin and quiet (`border-border/60`). In Light mode, cards have subtle paper borders; in Dark mode, cards use low-contrast stone outlines.
* **Surface Layering:** 
  * Background: Base canvas (`bg-background`).
  * Card Surface: Elevated panel (`bg-card`).
  * Inset Panel: `bg-muted/40` or `surface-panel` for nested code blocks or secondary instrument ledgers.
* **Zen Dot Grid (`console-grid`):** Graph inspection canvas and empty states use a subtle, low-opacity dot grid background (`bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px]`).
* **Zero Glassmorphism Overkill:** Floating dropdowns and popovers use clean backdrop blur (`bg-background/95 backdrop-blur-md border border-border`); hero cards avoid glassy stacks.

---

## 6. Component System & Shadcn Composition Rules

RenkonOS builds strictly on **shadcn/ui (v4)** and **Base UI** primitives. All code MUST adhere to these critical composition rules:

### A. Use Existing Components & Semantic Tokens
* **Never write custom styled `div` callouts:** Use `Alert`, `Badge`, `Card`, or `Empty`.
* **Never hardcode hex or Tailwind colors:** Use `bg-primary`, `bg-card`, `text-muted-foreground`, `border-border`.
* **Status Badges:** Use `<StatusBadge $status="online" | "active" | "offline" />` which combines a status dot with text (color alone is never used for accessibility).

### B. Layout & Spacing Rules
* **Use `flex` + `gap-*`:** NEVER use legacy `space-y-*` or `space-x-*`.
* **Use `size-*` for square elements:** `size-10` or `size-4`, NOT `w-10 h-10`.
* **Truncate Shorthand:** Use `truncate` instead of `overflow-hidden text-ellipsis whitespace-nowrap`.

### C. Form & Input Composition
* **Form Layout:** Always use `FieldGroup` + `Field` + `FieldLabel` + `FieldDescription`.
* **Input Groups:** Use `InputGroup` + `InputGroupInput` + `InputGroupAddon`.
* **Toggle Options (2–5 choices):** Use `ToggleGroup` + `ToggleGroupItem`.

### D. Icons & Accessibility
* **Product nouns:** `renkon-icons.ts` in `@renkonos/ui` (`SourcesIcon`, `GraphIcon`, `EntitiesIcon` and so on). One icon per concept, on every surface: navigation, panels, tool calls and empty states.
* **The seed:** each of these icons has exactly one solid dot, the fact that the thing holds. It has the icon's ink; only the active navigation item turns it to the maple seal (`--icon-seed`).
* **Plain actions and hardware:** `lucide-react` (`Plus`, `Copy`, `HardDrive`). Add no third set.
* **Line weight:** 1.5 on the 24 grid for both sets, set once in the dashboard's `styles.css`.
* **The mark:** `RenkonLogo` from 28px up; below that `RenkonMarkIcon`, its cut for small sizes.
* **Button Icons:** Use `data-icon="inline-start"` or `data-icon="inline-end"` on the icon inside `Button`.
* **No sizing classes on icons inside components:** Components handle icon size automatically via CSS.

---

## 7. Motion & Micro-Interactions

Motion in RenkonOS is **restrained, serene, and purposeful**.

* **Staggered Page Entrances:** Page sections fade in with subtle opacity transitions (`transition-opacity duration-300 ease-out`).
* **Hover States:** Subtle background shifts (`hover:bg-muted/50`) and border highlights (`hover:border-border`).
* **No Bounce / No Slide-in:** Zero spring physics, zero slide-in-from-bottom page transitions, and zero pulsing marketing halos.
* **Accessibility:** Honor `motion-reduce:transition-none` and `motion-reduce:animate-none` on all animated elements.

---

## 8. Do's and Don'ts

### ✅ DO
* **DO** support both **Light** and **Dark** modes gracefully across every component.
* **DO** use `<MetaLabel>` for every uppercase mono field caption.
* **DO** keep operational copy concise, quiet, and grounded (*“Graph nodes indexed”*, *“Query latency: 1.2ms”*).
* **DO** use `flex` with `gap-*` for all vertical and horizontal component stacks.
* **DO** read `apps/dashboard/docs/FRONTEND_PATTERNS.md` before writing new dashboard views.

### ❌ DON'T
* **DON'T** use generic AI purple/blue gradients or neon glow halos.
* **DON'T** use `rounded-full` on rectangular containers or icon boxes (reserve `rounded-full` for avatars and status dots).
* **DON'T** use raw Tailwind color classes like `bg-green-500` or `text-blue-600` in component code.
* **DON'T** invent custom callout boxes when `Alert` or `Card` exists in shadcn/ui.
* **DON'T** hardcode dark-mode-only overrides (`dark:bg-slate-900`) — rely on semantic tokens (`bg-background`).

---

## 9. Agent Pre-Flight Checklist

Before submitting UI code or reviewing components for RenkonOS, verify against this checklist:

- [ ] Does the UI render cleanly in **both** Light mode (`.light`) and Dark mode (`.dark`)?
- [ ] Are all colors derived from semantic CSS tokens (`bg-background`, `text-foreground`, `border-border`)?
- [ ] Is spacing handled via `gap-*` instead of legacy `space-y-*` / `space-x-*`?
- [ ] Are all equal dimensions written using `size-*` instead of `w-* h-*`?
- [ ] Are uppercase micro-labels formatted with `<MetaLabel>` (`font-mono text-[11px] uppercase tracking-widest`)?
- [ ] Are icons inside `Button` tagged with `data-icon` and free of manual size classes?
- [ ] Is the overall page layout wrapped in `<Shell>` with standard `space-y-8` containers?
