# Toolbar icon

"Bench": a bold P standing on a workbench top, in white on a deep teal tile (`#0b5560`).

| File | Use |
| --- | --- |
| `on.svg` | Active, 48 and 128 px: the tile plus an amber (`#ffb627`) dot, top right. |
| `on-small.svg` | Active, 16 and 32 px. Simpler mark: the bench legs are dropped. |
| `off.svg` | Idle, 48 and 128 px: the same tile, no dot. |
| `off-small.svg` | Idle, 16 and 32 px. |

The icon looks the same on every tab, so it never reads as broken or greyed out; the dot says
Powerbench has tools for this page. That is a difference of shape, not colour alone. The deep
tile was checked at 16 px on light, dark and teal browser themes.

The PNGs in `static/icons/` are these SVGs rendered by Chromium at exactly 16, 32, 48 and 128 px
(the small SVGs for 16 and 32). After changing an SVG, render it again at the same sizes and
replace the matching `on-*.png` or `off-*.png`.

The service worker shows the active icon on tabs where Powerbench has tools for the page
(`isPowerbenchPage` in `src/shared/page.ts`) and the idle one everywhere else, which is also
the manifest's default.
