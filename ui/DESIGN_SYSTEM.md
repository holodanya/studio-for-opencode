# Studio for OpenCode Design System

Obsidian pairs neutral dark surfaces with a light blue accent for focus, active controls and selection. Colour supplements icons and labels.

## 1. Source of truth

| Layer | File | Role |
| --- | --- | --- |
| CSS custom properties | `src/index.css` `:root` | Default (Obsidian) values |
| Runtime themes | `src/lib/appearance.ts` | Overwrites the same properties per theme / accent |
| Tailwind utilities | `src/index.css` `@theme inline` | `bg-surface`, `border-line`, `text-ink-3`, `bg-accent/15` … |

Components use the token utilities. Raw hexes, `bg-blue-*`, `bg-indigo-*`,
`bg-violet-*`, `bg-purple-*`, gradients, glows and `backdrop-blur` are not
allowed in `src/components/**` or `src/App.tsx`.

## 2. Colour tokens

### Surfaces

| Token | Utility | Value | Use |
| --- | --- | --- | --- |
| `--bg-canvas-deep` | `bg-canvas-deep` | `#070708` | Terminal, wells, inset code areas |
| `--bg-canvas` | `bg-canvas` | `#09090B` | App background, chat canvas |
| `--bg-sidebar` / `--bg-panel` | `bg-sidebar` / `bg-panel` | `#101012` | Sidebar, top bar, drawers, modals |
| `--bg-surface` / `--bg-card` | `bg-surface` / `bg-card` | `#141416` | Cards, composer, popovers, inputs |
| `--bg-elevated` | `bg-elevated` | `#1B1B1E` | Hover, raised controls |
| `--bg-active` | `bg-active` | `#222226` | Selected row / tab |
| `--code-bg` | `bg-code` | `#0C0C0E` | Code frames |

Each step is one notch lighter than the last. Never stack more than two
surface levels inside each other; separate with a hairline instead.

### Hairlines

| Token | Utility | Value | Use |
| --- | --- | --- | --- |
| `--border-subtle` | `border-line` | `rgba(255,255,255,0.08)` | Dividers, card edges |
| `--border-medium` | `border-line-medium` | `rgba(255,255,255,0.13)` | Inputs, buttons, popovers |
| `--border-strong` | `border-line-strong` | `rgba(255,255,255,0.22)` | Hover, focus-within, selected |

Borders are always `1px`.

### Text

| Token | Utility | Replaces | Value | Use |
| --- | --- | --- | --- | --- |
| `--text-primary` | `text-ink` | `text-zinc-50` | `#FAFAFA` | Titles, active labels |
| `--text-prose` | `text-prose` | `text-zinc-200` | `#E4E4E7` | Message body |
| `--text-secondary` | `text-ink-2` | `text-zinc-400` | `#C2C6D0` | Labels, secondary copy |
| `--text-muted` | `text-ink-3` | `text-zinc-500` | `#ADB3C0` | Placeholders, idle icons |
| `--text-subtle` | `text-ink-4` | `text-zinc-600` | `#9AA3B5` | Metadata, timestamps |

The `zinc` scale is the only Tailwind palette used for neutral text.

### Accent

| Token | Utility | Value | Use |
| --- | --- | --- | --- |
| `--accent` | `bg-accent` | `#92BBFF` | Primary button fill, active indicator |
| `--accent-hover` | `bg-accent-hover` | `#AFCDFF` | Primary button hover |
| `--accent-fg` | `text-accent-fg` | `#09090B` | Text on a solid accent fill |
| `--accent-bright` | `text-accent-bright` | `#ACCBFF` | Active text, links |
| `--accent-pale` | `text-accent-pale` | `#C9DFFF` | Text on a soft accent fill |
| `--accent-soft` | `bg-accent/10` | `rgba(146,187,255,0.10)` | Selected fill |
| `--accent-soft-hover` | `bg-accent/15` | `rgba(146,187,255,0.15)` | Selected fill, hover |
| `--accent-border` | `border-accent/25` | `rgba(146,187,255,0.22)` | Selected outline |

A solid accent fill always pairs with `text-accent-fg`, never `text-white`.

### Semantic

| Token | Utility | Value | Meaning |
| --- | --- | --- | --- |
| `--ok` | `text-ok` / `bg-ok` / `emerald-400` | `#34D399` | Online, added, done |
| `--err` | `text-err` / `bg-err` / `red-400` | `#F87171` | Error, removed, destructive |
| `--warn` | `text-warn` / `bg-warn` / `amber-400` | `#FBBF24` | Warning, pending, needs approval |

Response metrics use opaque `text-meta` with tabular digits. Speed uses mint, time uses secondary ink, tokens use the accent, cache uses lavender and cost uses sand. Keep units with values when wrapping.

- Allowed on status dots (≤ 8px), diff lines, a 12–14px icon, a short word
  of status text, and critical alerts.
- Tinted fills stay at or below `/10`, tinted borders at or below `/25`.
- Never on headers, cards, whole rows or backgrounds as decoration.
- Categories (agent role, provider, tool type) are told apart by icon and
  label, not by hue.

## 3. Typography

| Role | Family | Notes |
| --- | --- | --- |
| Interface & prose | Geist Variable (`--font-sans`) | Self-hosted via `@fontsource-variable/geist` |
| Data | JetBrains Mono Variable (`--font-mono`) | Paths, model IDs, branch names, shortcuts, code |

Fallbacks: Inter / system UI, then SF Mono / Cascadia Code.

| Step | Size / line | Weight | Tracking | Use |
| --- | --- | --- | --- | --- |
| Display | 20 / 26 | 600 | `-0.015em` | Empty state, modal title |
| Title | 14 / 20 | 600 | `-0.015em` | Panel and section titles |
| Body | 13 / 20 | 400 | `0` | Controls, lists |
| Prose | 15 / 1.7 (user-set 13–17) | 400 | `-0.003em` | Chat messages |
| Label | 12 / 16 | 500 | `0` | Buttons, tabs, field labels |
| Caption | 11 / 14 | 400 | `0` | Compact badges (`text-caption`) |
| Meta (`text-meta`) | 12 / 16 | 400–500 | `0` | Timestamps, counts, hints |
| Mono | 12 / 18 | 400 | `0` | Paths, IDs, shortcuts |

- Sentence case everywhere. No tracked-out all-caps eyebrows.
- `tabular-nums` (`.tnum` or `tabular-nums`) on every number that updates or
  sits in a column: tokens, context %, timers, quotas, costs.
- Prose column is capped by `--studio-chat-max-w` (800px default, ≈ 75–80
  characters).

## 4. Spacing, radius, elevation

Spacing follows the 4px grid: `4 · 8 · 12 · 16 · 24 · 32`.

| Element | Height | Padding-x |
| --- | --- | --- |
| Top bar, pane tab bar | 44 / 36 | 12 |
| Toolbar control (picker, pill, icon button) | 28 | 8–10 |
| Sidebar / list row | 30–32 | 8–10 |
| Primary / secondary button | 28–32 | 12 |
| Input | 32 | 10 |

| Radius | Utility | Value | Use |
| --- | --- | --- | --- |
| Micro | `rounded-md` | 4px | Badges, kbd caps, checkboxes |
| Control | `rounded-lg` / `rounded-xl` | 6 / 8px | Buttons, inputs, pills, rows / cards, tool blocks |
| Container | `rounded-2xl` | 12px | Popovers, modals, composer |
| Round | `rounded-full` | — | Status dots, avatars, switches only |

The Tailwind radius scale is remapped in `@theme` (`md` 4, `lg` 6, `xl` 8,
`2xl` 12), so the utility name states the role, not a pixel value.

Elevation is a `border-line-medium` hairline plus one neutral shadow
(`shadow-xl` on popovers, `shadow-2xl` on modals). No coloured shadows, no
glows, no blur. Modal scrims are flat `bg-black/60`.

## 5. Interaction

- Transitions: 120ms, colour / background / border / opacity only.
- Hover: surface goes up one step (`bg-elevated` or `bg-white/5`), text one
  step brighter.
- Selected: `bg-active` (or `bg-accent/10`) + `text-ink`; a 1px white top rule
  marks the focused split pane.
- Keyboard focus: `outline: 1px solid var(--accent-bright)`, offset 1px,
  set globally on `:focus-visible`. Text fields show `border-line-strong`
  instead.
- Disabled: `opacity-40`, no pointer events.
- Motion that is not a response to input is limited to the streaming caret
  and running-state indicators, and is removed under
  `prefers-reduced-motion` and the Animations setting.

## 6. Component patterns

Shared class names live in `src/index.css` `@layer components`: `.tb-btn`,
`.tb-icon`, `.menu`, `.menu-item`, `.menu-label`, `.btn-primary`,
`.btn-secondary`, `.btn-ghost`, `.field`, `.badge`, `.kbd`.

**Primary button** — `h-8 px-3 rounded-lg bg-accent text-accent-fg text-[12px] font-medium hover:bg-accent-hover`. One per view.

**Secondary button** — `h-8 px-3 rounded-lg border border-line-medium text-ink-2 hover:bg-elevated hover:text-ink`.

**Ghost / icon button** — `h-7 w-7 rounded-lg text-ink-3 hover:bg-white/5 hover:text-ink`. Icons are `lucide-react`, 14–16px, stroke 1.5. No emoji as icons.

**Destructive** — text `text-red-400`, hover `bg-red-400/10`. Never a solid red fill.

**Toolbar picker** — `h-7 rounded-lg border border-line px-2 text-[12px]`; value in `text-ink`, label in `text-ink-3`, mono for IDs; chevron `text-ink-4`.

**Popover / menu** — `rounded-2xl border border-line-medium bg-surface shadow-xl p-1`; rows `rounded-lg px-2`; highlighted row `bg-elevated`; selected row carries a 14px check on the right. Section headings are `text-meta text-ink-3`, sentence case.

**Modal** — scrim `bg-black/60`; panel `rounded-2xl border border-line-medium bg-panel shadow-2xl`; header 48px with a `border-b border-line`.

**Input** — `h-8 rounded-lg border border-line-medium bg-canvas px-2.5 text-[13px] placeholder:text-ink-4 focus:border-line-strong`.

**Badge** — `rounded-md border border-line px-1.5 text-caption text-ink-2`. Use at most one per row; prefer plain meta text.

**Status dot** — `h-1.5 w-1.5 rounded-full` in `bg-ok` / `bg-warn` / `bg-err`, or `bg-ink-4` for idle. No glow.

**List row** — single line, 30–32px; title `text-ink-2` → `text-ink` when selected; meta right-aligned in `text-ink-4 tabular-nums`.

**Message** — user turn: right-aligned, `bg-elevated` block with `rounded-2xl`, no border colour. Assistant turn: unboxed prose on the canvas. The two are separated by space, not by colour.

**Tool block** — one hairline frame (`border-line rounded-xl`), a 32px header row with icon, mono target and right-aligned status; body in mono on `bg-code`. Running state is a neutral spinner; failure is a red status word, not a red card.

**Code frame** — `bg-code`, hairline border, 8px radius. Syntax highlighting is greyscale: keywords white/600, strings `--text-secondary`, comments `--text-subtle` italic. Only diff additions/deletions use colour.

**Toast** — `rounded-xl border border-line-medium bg-elevated`, a semantic dot on the left, plain text.

## 7. Themes

Stored theme IDs are stable. Obsidian uses Sky by default. Explicit accent choices, including Chalk, take precedence.
