# Notorious logo: Clover (final)

Chosen on 2026-10-04. One mark, three solid colors, no gradients. Full spec (construction, clear
space, sizes, lockups, icons, color, misuse): board "Notorious logo: Clover" on the logo canvas.

## Files

- `svg/mark/` clover in accent, ink, white; `clover-small-*` is the small cut for 16 to 23 px.
- `svg/wordmark/` "notorious" as outlined Bricolage Grotesque 800, hand kerned (no font needed).
- `svg/lockup/` horizontal and stacked, in accent-ink (light), accent-white (dark), ink, white.
- `svg/app-icon/` macOS squircle and Windows rounded square, white mark on accent; `*-small` for 32
  px and below.
- `svg/favicon.svg` (accent, small cut), `svg/menu-bar-template.svg` (black, macOS template image).
- `png/app-icon/` mac 16 to 1024, win 16 to 512; `png/favicon-*`; `png/menu-bar-template(@2x).png`.
  Transparent backgrounds.
- `tokens.json` colors, contrast ratios, geometry, clear space, minimum sizes.
- `source/` the generator: `cd source/work-export && node export.js <out> && node png.js <out>`
  (needs opentype.js; png.js needs playwright-core and Chromium).

## Rules in one breath

Colors: accent #FF5A36, ink #0A0A0A, white #FFFFFF, on paper #FAFAF9 or night #0E0E0E. Accent is
2.97:1 on paper, so it carries the mark and large type, never small text. Small cut below 24 px.
Minimum: mark 16 px, horizontal lockup 20 px mark height, stacked lockup 72 px wide. Clear space X =
the center ring (0.30 of the mark height) on every side.
