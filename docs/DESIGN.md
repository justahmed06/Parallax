# Design system

Vintage elegance meets futuristic intelligence: smoked crystal over an atmospheric emerald field, a serif voice for identity, and quiet,
precise UI type for work. Only a dark theme ships; tokens are structured so a light theme needs only another `[data-theme]` block.

## Tokens (`src/index.css`)

| Role | Token | Value |
|---|---|---|
| Background | `--px-bg` (obsidian) | `#101512` |
| Surface base | `--px-forest` | `#19211D` |
| Accent | `--px-accent` (emerald) | `#36B87A` |
| Heritage | `--px-heritage` (gold) / `--px-heritage-text` | `#B49A65` / `#C9B07C` |
| Primary text | `--px-text-1` (ivory) | `#F2EFE6` |
| Secondary text | `--px-text-2` (sage) | `#A3B0A7` |
| Tertiary text | `--px-text-3` | `#93A097` |
| Caution | `--px-caution` | `#D2A85A` |
| Danger (warnings and destructive actions only) | `--px-danger` / `--px-danger-text` | `#C65D60` / `#E48B8E` |

Tailwind colour names (`ink`, `surface`, `emerald`, `gold`, `ivory`, `sage`, `crimson`, …) map onto these variables.

### Material hierarchy

| Level | Class | Use |
|---|---|---|
| 0 | `.glass-0` | Mobile chrome strip |
| 1 | `.glass-1` | Floating navigation |
| 2 | `.glass` / `.panel` | Content panels |
| 3 | `.glass-3` | Dialogs |
| Inset | `.well` / `.field` | Inputs, code, disclosures |

Without `backdrop-filter`, or with `prefers-reduced-transparency: reduce`, every glass level falls back to an opaque surface so contrast
never depends on what lies behind it. The background is three soft radial gradients (two emerald, one faint gold); there are no botanical
shapes, orbital rings or particles.

## Typography

- **Cormorant Garamond** (OFL): wordmark, entrance hero, the run-name hero and ornamental numerals.
- **Poppins** (OFL, Indian Type Foundry; via Fontsource): Regular 400 for body text, Medium 500 for navigation and controls (buttons, tabs,
  nav items, disclosures), SemiBold 600 for workspace headings (`.ui-heading`, in-panel headings). Workspace heading sizes are one step
  smaller than the serif sizes they replaced, to account for Poppins' larger x-height.
- **Google Sans** (the originally specified UI face) is proprietary and is neither bundled nor referenced; Poppins replaces it by the
  owner's decision.
- **IBM Plex Mono** (OFL): metrics (`.metric`, tabular numerals), identifiers, eyebrows.

## Iconography

Material Symbols Rounded (Apache-2.0) via `@material-symbols/svg-400`, inlined as SVG paths at build time (`src/components/icons.tsx`).
Icons are `aria-hidden`; every icon-only control (`IconButton`) requires an accessible name.

## Layout and navigation

- **Entrance:** minimal header (logo, key status), hero and the onboarding card.
- **Workspace:** a floating smoked-glass sidebar from 1024 px (logo, research identity, status and coverage, five views, ledger, new
  research). Below 1024 px a top bar with a disclosure menu (`aria-expanded`, `aria-controls`, Escape closes and returns focus).
- Views: Overview, Landscape, Evidence, Decisions, Briefs (route id `execution`). No settings or account menus exist, because those features do not.
- **Skip link** is the first Tab stop; it focuses `<main tabindex="-1">` and does not change the hash route.

## Onboarding

Three freely navigable tabs with WAI-ARIA tab semantics and roving focus (arrow keys, Home, End): **Product** (name, stage, website, repo,
description), **Context** (audience, objectives, philosophy, constraints, capabilities, pasted documentation), **Configuration**
(competitors, credit ceiling, outbound-data disclosure and egress toggles). Validation uses the shared Zod schema; the first error's tab
opens, the field is focused and marked `aria-invalid` with a described error; tabs show error counts.

## Motion

Soft crossfades (`.animate-fade`, 360 ms) between views, gentle rises for panels, a breathing indicator for active stages. All motion is
reduced to near zero under `prefers-reduced-motion`. Progress shows real stages and an activity feed; no percentages are invented.

## Contrast (WCAG 2.2 AA)

Measured by compositing each surface over the most luminous point of the background (obsidian + 11 % emerald + 4.5 % gold):

| Surface | ivory | sage | text-3 | emerald | gold-text | amber | danger-text |
|---|---|---|---|---|---|---|---|
| Page (brightest glow) | 12.76 | 6.52 | 5.39 | 5.80 | 6.98 | 6.63 | 5.86 |
| glass-1 navigation | 14.38 | 7.34 | 6.08 | 6.53 | 7.86 | 7.47 | 6.60 |
| glass-2 panel | 14.04 | 7.17 | 5.93 | 6.37 | 7.67 | 7.29 | 6.44 |
| glass-3 dialog | 13.02 | 6.65 | 5.50 | 5.91 | 7.12 | 6.77 | 5.98 |
| Emerald 12 % (active item) | 11.48 | 5.86 | 4.85 | 5.21 | 6.28 | 5.97 | 5.27 |

Every text token is at least 4.5:1 on every measured surface (lowest 4.85:1). Ink on the emerald primary button is 7.29:1 (8.68:1 on
hover). Plain gold `#B49A65` is used for non-text accents; gold text uses `#C9B07C`.

## Density

Spacing contracts at small widths (cards drop padding, tables become stacked rows, badges truncate within their container). Verified free
of horizontal overflow at 320, 390, 768, 1024 and 1440 px.
