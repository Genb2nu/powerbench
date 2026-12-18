# Toolbar icon

Direction B, "Bench": a bold P standing on a workbench top, on the Powerbench teal (`#0e6e78`).

| File | Use |
| --- | --- |
| `on.svg` | Enabled, 48 and 128 px. Solid teal tile, white mark. |
| `on-small.svg` | Enabled, 16 and 32 px. Simpler mark: the bench legs are dropped. |
| `off.svg` | Disabled, 48 and 128 px. Hollow grey (`#7d848c`) outline tile, no fill. |
| `off-small.svg` | Disabled, 16 and 32 px. |

Disabled reads as off by its shape (hollow, not filled) as well as its colour, so it works for
colour-blind users and on both light and dark toolbars.

The PNGs in `static/icons/` are these SVGs rendered by Chromium at exactly 16, 32, 48 and 128 px
(the small SVGs for 16 and 32). After changing an SVG, render it again at the same sizes and
replace the matching `on-*.png` or `off-*.png`.

The service worker shows the enabled icon on tabs where Powerbench has tools for the page
(`isPowerbenchPage` in `src/shared/page.ts`) and the disabled one everywhere else, which is also
the manifest's default.
