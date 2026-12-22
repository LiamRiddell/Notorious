# @notorious/ui

The Notorious UI kit: Signal tokens and components built on shadcn/ui.

The kit is where design-philosophy.md becomes code: every state, motion, material and radius a
surface uses is the kit's, read from its tokens, so the app and the plugins write no values of their
own (ADR-0402).

May depend on: nothing inside Notorious (see engineering.md).

## React components

`src/base/` holds shadcn/ui's components (Radix underneath) exactly as the shadcn CLI writes them;
`deno task shadcn:sync <cli project>/src` brings them in, changing only their import paths, and
nothing else there is edited by hand. `@notorious/ui/react` wraps them as the kit's components
(Button, IconButton, TextField, Panel, Toolbar, ContextMenu, Dialog, Toast), styled by Tailwind
classes whose theme is the kit's tokens, with their stories in `STORIES`, which the tests render in
both themes (ADR-0016). The app imports these, never the base or Radix.

## The title bar

`src/titleBar.ts` draws stage one of the app's own title bar for the desktop window (titlebar.md):
its HTML, CSS and one script, whose SHA-256 the page's Content Security Policy names. Its caption
glyphs are Windows' own icon font, as titlebar.md section 2.9 asks; other icons come from
`iconSvg()`.

## The brand

`brand/` holds the final Clover logo (chosen on 2026-10-04): the marks, wordmark, lockups, app
icons, favicon and `tokens.json`, exactly as exported from the logo canvas, with the rules in
`brand/README.md`. Code draws the mark through `markSvg()` in `src/brand.ts`, which applies the size
rules (16 px minimum, the small cut below 24 px) and allows only the accent, ink and white colors. A
test checks that its geometry and colors match the exported files, so the two cannot drift apart.

## Tokens

Every design token (colors per theme, type, spacing, radii, shadows, sizes, strokes, blurs,
opacities, scales, durations, easing, layers) comes from `tokens/tokens.json`, the design kit's file
with the tokens added here for it (tokens.md). `deno task tokens:sync` generates `src/tokens.ts`,
`src/sizeTokens.ts`, `src/motionTokens.ts`, `src/colorTokens.ts` and `src/typeTokens.ts` from it;
never edit those modules by hand. CSS reads custom properties from `tokensCss()`, which is the kit's
`tokens.css` byte for byte (a test holds it there), and code reads numbers (`SIZE["control-md"]` is
36, `DURATION["duration-base"]` 200, `OPACITY["opacity-disabled"]` 0.45, `SCALE["scale-pressed"]`
0.97) or colors (`color("card", "dark")`). `KIT_AMENDMENTS_CSS` (`src/kitAmendments.ts`) holds the
rules the design specification gives the kit that its synced build does not carry yet, each until a
sync brings it: the working mark's breath and the chrome geometry of the reference whiteboard parity
pass (`ISLAND_CSS`, `FLOATING_RADIUS_CSS`, `FLYOUT_CSS` and `SWATCH_HOVER_CSS`, tokens.md "The
chrome geometry"). `densityCss()` adds the type ramp as `font` shorthands. The full story is in
tokens.md.

## Icons

`iconSvg({ name, size, filled, label })` draws an icon by its kit name (`search`, `chevron-down`) as
inline SVG in `currentColor`. Sizes are `xs` to `xl` (14 to 24 px, default `md` 18) or pixels from 8
to 512, drawn at the nearest whole pixel. An unknown name draws a quiet dashed square, so a typo
shows without breaking a layout. A glyph whose ink sits off center moves by its optical nudge in
whole pixels (`iconNudge`, `iconViewBox`).

The names map to Phosphor drawings in `icons/phosphor.json`, the one place the set is chosen
(icons.md, ADR-0420). `deno task icons:sync` fetches the drawings at the version the map pins,
rewrites them into the kit's `0 -960 960 960` box and writes `src/iconPaths.ts`; it is run only when
the map or the version changes. The kit's own Icon draws the same table: `src/kitGlobals.ts` hands
it over as `window.NuiIconSet` (`iconSet()`) before the kit's build loads. The drawings are under
the MIT License, in `icons/LICENSE`.
