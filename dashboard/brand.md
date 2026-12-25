# Brand — Clinic Dashboard

_Status: active_

Minimal, calm console for clinic staff. Neutral surfaces, one accent, semantic
colour only where it carries meaning (mode, health, emergencies).

## Palette (oklch, defined in `src/app/globals.css`)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--primary` | oklch(0.50 0.08 185) | oklch(0.78 0.09 185) | Primary actions, active nav, "Live" dot |
| `--background` | oklch(0.985 0.003 90) | oklch(0.16 0.005 260) | Page |
| `--card` | oklch(1 0 0) | oklch(0.21 0.006 260) | Cards, panels |
| `--muted-foreground` | oklch(0.50 0.01 260) | oklch(0.70 0.01 260) | Secondary text (AA on both) |
| `--warning` | oklch(0.72 0.15 75) | oklch(0.80 0.14 75) | `human` mode, paused |
| `--destructive` | oklch(0.55 0.21 27) | oklch(0.68 0.19 25) | Emergency, cancel, errors |
| `--success` | oklch(0.60 0.13 155) | oklch(0.75 0.14 155) | Reachable, confirmed |

Rule: never use the accent for status; never use a status colour for decoration.

## Typography

Geist (sans) for everything; Geist Mono for phone numbers, ids and timestamps.
Numbers in stat tiles use `tabular-nums`.

## Voice

Short, specific, active. "No handoffs waiting" not "There is currently no data".

## Conventions added in the polish pass (2026-12-25)

- Sparklines: one series per tile, line in `--muted-foreground` at 70%, current day
  as a `--primary` dot; no axes, native per-point tooltip. Deltas are coloured by
  direction × whether up is good (`--success` / `--destructive`), muted when flat.
- Numbers: `tabular-nums` in tables, lists and `dl`s (set globally); stat-tile
  values keep proportional figures.
- Status chips: `new` = accent, `confirmed` = success tint, `cancelled` = muted,
  `no_show` = destructive tint. Handoff rows use the warning tint; emergencies get
  a 2 px `--destructive` left bar.
- Motion: colour/transform transitions at 100 ms ease-out only; reduced motion
  disables them globally.
- Theme: system by default; the sidebar toggle cycles system → light → dark and
  persists via next-themes.
