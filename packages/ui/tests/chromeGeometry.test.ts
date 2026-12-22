import { DISABLED_CSS } from "../src/kitPressed.ts";
import { REDUCED_MOTION_CSS } from "../src/kitReducedMotion.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { SIZE_TOKENS } from "../src/sizeTokens.ts";
import {
  CHROME_TYPE_CSS,
  densityCss,
  FLOATING_RADIUS_CSS,
  FLYOUT_CSS,
  FLYOUT_MOTION_CSS,
  FORCED_COLORS_CSS,
  ISLAND_CSS,
  ISLAND_DETAILS_CSS,
  KIT_AMENDMENTS_CSS,
  MENU_GEOMETRY_CSS,
  MENU_MOTION_CSS,
  SEGMENTED_THUMB_CSS,
  SWATCH_HOVER_CSS,
  TITLE_STRIP_CSS,
  tokensCss,
  TOOLTIP_CSS,
  UNAVAILABLE_TOOL_CSS,
  VISUAL_PASS_CSS,
} from "../module.ts";

const css = tokensCss();
// The type ramp's `font` shorthands (`--text-small`) come from densityCss, which the page also carries.
const page = `${css}
${densityCss()}`;
const kitCss = await Deno.readTextFile(new URL("../src/kit/bundle.css", import.meta.url));
const geometry = [
  ISLAND_CSS,
  FLOATING_RADIUS_CSS,
  FLYOUT_CSS,
  SWATCH_HOVER_CSS,
  MENU_GEOMETRY_CSS,
  TOOLTIP_CSS,
  VISUAL_PASS_CSS,
  CHROME_TYPE_CSS,
];

/**
 * Every custom property a sheet reads with `var(...)`, kit-private ones (`--nui-`) left out.
 */
function readTokens(sheet: string): string[] {
  const names = [...sheet.matchAll(/var\(--([a-z0-9-]+)\)/g)].map((match) => match[1] ?? "");
  return [...new Set(names)].filter((name) => !name.startsWith("nui-"));
}

/**
 * Every rule of a sheet, the `@media` wrapper lines dropped.
 */
function rulesOf(sheet: string): string[] {
  return sheet.split("\n").map((line) => line.trim()).filter((line) =>
    line.includes("{") && line.includes("}")
  );
}

Deno.test("chrome geometry: the role tokens hold the reference whiteboard's measured values on the 4 px step", () => {
  assertStringIncludes(css, "--island-size: calc(var(--space-unit) * 12);");
  assertStringIncludes(css, "--island-control: calc(var(--space-unit) * 10);");
  assertStringIncludes(css, "--island-padding: calc(var(--space-unit) * 1);");
  assertStringIncludes(css, "--flyout-padding: calc(var(--space-unit) * 3);");
  assertStringIncludes(css, "--flyout-row: calc(var(--space-unit) * 10);");
  // The corners nest: the island's radius less its padding is the radius of a control in it.
  assertStringIncludes(css, "--radius-island: 16px;");
  assertStringIncludes(css, "--radius-island-item: 12px;");
  // ADR-0425: the reference whiteboard's sticky swatches and swatch hover.
  assertStringIncludes(css, "--swatch-sticky: 50px;");
  assertStringIncludes(css, "--scale-swatch-hover: 1.07;");
});

Deno.test("chrome geometry: a flyout row is 40 at 12 with 14 px words, and sticky colors are 50 squares", () => {
  assertStringIncludes(FLYOUT_CSS, "border-radius: var(--radius-island-item)");
  assertStringIncludes(FLYOUT_CSS, "font: var(--text-small) var(--font-sans)");
  assertStringIncludes(FLYOUT_CSS, "repeat(3, var(--swatch-sticky))");
  assert(!FLYOUT_CSS.includes("radius-full"), "a sticky swatch is a square, not a circle");
});

Deno.test("chrome geometry: a flyout the kit cut to the window scrolls and draws no color bubbles (#3204)", () => {
  assertStringIncludes(
    FLYOUT_CSS,
    ':root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell)[style*="max-height"] { overflow-y: auto; scroll-padding: var(--space-8) var(--space-2) var(--space-2); scrollbar-width: thin; }',
  );
  assertStringIncludes(
    FLYOUT_CSS,
    ':root .nui-tool-flyout[style*="max-height"] .nui-tool-flyout__swatch-tip { display: none; }',
  );
  // The rule that lets a bubble hang outside an uncut flyout stays, ahead of the scrolling one.
  const visible = FLYOUT_CSS.indexOf("{ overflow: visible; }");
  assert(visible >= 0 && visible < FLYOUT_CSS.indexOf("overflow-y: auto"), "visible first");
});

Deno.test("chrome geometry: the sticky flyout is 136 wide with square swatches and a 112 wide Stack button (ADR-0461)", () => {
  const swatchCell = FLYOUT_CSS.split("\n").find((line) =>
    line.includes(".nui-tool-flyout__swatch-cell {")
  );
  assertStringIncludes(swatchCell ?? "", "border-radius: 0;");
  assert(
    !(swatchCell ?? "").includes("radius-sm"),
    "The reference whiteboard's swatches have no rounding",
  );
  // Two 50 swatches, the 8 gap and the 4 beside them make the 112 inside the 12 padding.
  assertStringIncludes(
    FLYOUT_CSS,
    "calc(var(--swatch-sticky) * 2 + var(--space-2) + var(--space-1) + var(--flyout-padding) * 2)",
  );
  const stack = FLYOUT_CSS.split("\n").filter((line) =>
    line.includes('[data-cols="2"])') && line.includes(".nui-tool-flyout__row")
  ).join("\n");
  assertStringIncludes(stack, "border-radius: var(--radius-md)");
  assertStringIncludes(stack, "display: none");
  assertStringIncludes(stack, "font-weight: 600");
});

Deno.test("chrome geometry: every token a rule reads is a token the page declares", () => {
  for (const name of readTokens(geometry.join("\n"))) {
    assert(page.includes(`--${name}:`), `--${name} is declared`);
  }
});

Deno.test("chrome geometry: every rule amends a part the kit draws", () => {
  for (
    const part of [
      "nui-toolbar",
      "nui-zoom-control",
      "nui-context-toolbar__bar",
      "nui-tool-flyout__row",
      "nui-tool-flyout__swatch-cell",
      "nui-style-popover__swatch",
      "nui-minimap__map",
      "nui-find-bar__field",
      "nui-toast",
      "nui-banner",
      "nui-menu",
      "nui-menu__text",
      "nui-context-toolbar__rule",
      "nui-context-toolbar__btn",
    ]
  ) {
    assert(kitCss.includes(`.${part}`), `${part} is in the kit's sheet`);
    assert(geometry.some((sheet) => sheet.includes(`.${part}`)), `${part} is amended`);
  }
});

Deno.test("chrome geometry: hostile: no literal length, color or duration slips into a rule", () => {
  for (const rule of rulesOf(geometry.join("\n"))) {
    const body = rule.slice(rule.indexOf("{"));
    // 1px is the one literal length the kit allows (tokens.json, the stroke family's note).
    const lengths = body.replaceAll(/\b1px\b/g, "");
    assert(!/\d+(px|ms|rem|em)\b/.test(lengths), `no literal unit in ${rule}`);
    assert(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(body), `no literal color in ${rule}`);
    assert(rule.startsWith(":root"), `out-ranks the kit's rule: ${rule}`);
  }
  // Only the kit's reduced forms, mirrored under the policy's mark, carry `!important`, as the
  // kit's own do (kitReducedMotion.ts).
  const outside = KIT_AMENDMENTS_CSS.replace(REDUCED_MOTION_CSS, "");
  assert(!/<\/style|!important/i.test(outside));
  assertEquals(KIT_AMENDMENTS_CSS.split("{").length, KIT_AMENDMENTS_CSS.split("}").length);
});

Deno.test("chrome geometry: a swatch scales only when the person allows motion, never when disabled", () => {
  // Every scale rule reads the motion policy's mark on the root (ADR-0412), never the system.
  for (const rule of rulesOf(SWATCH_HOVER_CSS)) {
    assertStringIncludes(rule, ":root:not([data-reduced-motion])");
  }
  assert(!SWATCH_HOVER_CSS.includes("prefers-reduced-motion"));
  assertStringIncludes(SWATCH_HOVER_CSS, "scale(var(--scale-swatch-hover))");
  assertStringIncludes(SWATCH_HOVER_CSS, "scale(var(--scale-pressed))");
  for (
    const rule of rulesOf(SWATCH_HOVER_CSS).filter((line) => line.includes("transform: scale"))
  ) {
    assertStringIncludes(rule, ":not(:disabled)");
  }
});

Deno.test("chrome geometry: the page carries every amendment once, after the breath", () => {
  for (const sheet of geometry) assertEquals(KIT_AMENDMENTS_CSS.split(sheet).length, 2);
  assert(KIT_AMENDMENTS_CSS.indexOf(ISLAND_CSS) > 0);
});

Deno.test("chrome geometry: a pill banner and a workspace banner keep their own shape", () => {
  assertStringIncludes(
    FLOATING_RADIUS_CSS,
    '.nui-banner[data-placement="canvas"]:not([data-shape="pill"])',
  );
  assert(!/:is\([^)]*nui-banner/.test(FLOATING_RADIUS_CSS));
});

Deno.test("chrome geometry: a menu is a 20 shell padded 6 with 32 rows at 12 (ADR-0429)", () => {
  assertStringIncludes(css, "--radius-menu: 20px;");
  assertStringIncludes(css, "--radius-menu-row: 12px;");
  assertStringIncludes(css, "--menu-padding: calc(var(--space-unit) * 1.5);");
  assertStringIncludes(css, "--menu-row: calc(var(--space-unit) * 8);");
  assertStringIncludes(MENU_GEOMETRY_CSS, "border-radius: var(--radius-menu)");
  assertStringIncludes(MENU_GEOMETRY_CSS, "--nui-menu-pad: var(--menu-padding)");
  // A row's glyph is icon-sm 16 whatever size the kit draws it (#2514).
  assertStringIncludes(
    MENU_GEOMETRY_CSS,
    ".nui-menu__lead .nui-icon { width: var(--icon-sm); height: var(--icon-sm); }",
  );
  // Both sizes take the one row; the small menu no longer keeps radius-md.
  assertStringIncludes(
    MENU_GEOMETRY_CSS,
    '.nui-menu[data-size="sm"] { --nui-menu-row: var(--menu-row); --nui-menu-radius: var(--radius-menu-row); }',
  );
});

Deno.test("chrome geometry: the find bar enters from the top edge and leaves upward, and fades under reduced motion (#1710)", () => {
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    "animation: nui-find-enter var(--duration-base) var(--ease-out-strong) both",
  );
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    "animation: nui-find-exit var(--duration-swap) var(--ease-exit) both; pointer-events: none;",
  );
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    ':root[data-reduced-motion] [data-find-bar] > [data-measure="find-bar"] { animation: nui-flyout-fade',
  );
});

Deno.test("chrome geometry: the minimap opens and leaves on the ladder, and fades under reduced motion (#1709)", () => {
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    "animation: nui-minimap-enter var(--duration-base) var(--ease-out-strong) both",
  );
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    "animation: nui-minimap-exit var(--duration-swap) var(--ease-exit) both; pointer-events: none;",
  );
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    ":root[data-reduced-motion] .nui-zoom-control__map .nui-minimap { animation: nui-flyout-fade",
  );
});

Deno.test("chrome geometry: the rail's boxes take no press, only its islands and flyouts do (#1789)", () => {
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    ":root [data-tool-rail], :root [data-tool-rail] .nui-tool-rail { pointer-events: none; }",
  );
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    ":root [data-tool-rail] .nui-tool-rail > * { pointer-events: auto; }",
  );
});

Deno.test("chrome geometry: the context toolbar's cells sit 2 apart, its rules 32 tall", () => {
  assertStringIncludes(ISLAND_CSS, "padding: 0 var(--island-padding); gap: var(--space-0-5);");
  assertStringIncludes(ISLAND_CSS, "--nui-hit: calc(var(--island-control) + var(--space-0-5))");
  assertStringIncludes(
    ISLAND_CSS,
    ".nui-context-toolbar__rule { align-self: stretch; height: auto;",
  );
});

Deno.test("chrome geometry: a swatch the app draws itself joins by data-swatch, on or in a button", () => {
  const allowed = ":root:not([data-reduced-motion])";
  assertStringIncludes(SWATCH_HOVER_CSS, `${allowed} button:hover:not(:disabled) > [data-swatch]`);
  assertStringIncludes(SWATCH_HOVER_CSS, `${allowed} button[data-swatch]:hover:not(:disabled)`);
  assertStringIncludes(
    SWATCH_HOVER_CSS,
    `${allowed} button[data-swatch]:is(:active, [data-key-press="true"]):not(:disabled)`,
  );
});

Deno.test("chrome geometry: a tooltip's key cap is radius-sm, padded 2 by 6, one line tall (V47)", () => {
  const cap = TOOLTIP_CSS.split("\n").find((rule) => rule.includes(".nui-kbd__key")) ?? "";
  assertStringIncludes(cap, "padding: var(--space-0-5) var(--space-1-5);");
  assertStringIncludes(cap, "border-radius: var(--radius-sm);");
  // No edge and no fixed height, so the cap is its line and padding: 16 + 2 * 2 = 20, the
  // bubble's own line, and never taller than the bubble's 32.
  assertStringIncludes(cap, "border-width: 0;");
  assertStringIncludes(cap, "height: auto;");
});

Deno.test("chrome geometry: one tooltip bubble in the tooltip tokens, over menus (spec 4.6)", () => {
  assertStringIncludes(TOOLTIP_CSS, "background: var(--tooltip)");
  assertStringIncludes(TOOLTIP_CSS, "color: var(--tooltip-foreground)");
  assertStringIncludes(TOOLTIP_CSS, "--nui-kbd-bg: var(--tooltip-inset)");
  assertStringIncludes(TOOLTIP_CSS, "z-index: var(--z-tooltip)");
  assert(!TOOLTIP_CSS.includes("var(--primary)"), "never the primary fill");
  // ADR-0430: the reference whiteboard's words and padding on every tooltip, with no rule kept for
  // the rail alone.
  assertStringIncludes(TOOLTIP_CSS, "padding: var(--space-1-5) var(--space-2)");
  assertStringIncludes(TOOLTIP_CSS, "font-size: var(--text-small-size)");
  assertStringIncludes(TOOLTIP_CSS, "font-weight: 400");
  assert(
    !KIT_AMENDMENTS_CSS.includes("[data-tool-rail] .nui-tooltip"),
    "one source for the bubble",
  );
});

Deno.test("chrome geometry: a menu's row and words are 14 px at 400, at both sizes", () => {
  assertStringIncludes(MENU_GEOMETRY_CSS, ":root .nui-menu { font-size: var(--text-small-size);");
  assertStringIncludes(MENU_GEOMETRY_CSS, ".nui-menu__text:is(.text-body-medium, .text-label)");
  assertStringIncludes(MENU_GEOMETRY_CSS, "font-weight: 400");
});

Deno.test("chrome geometry: a menu enters on the ladder and fades alone with reduced motion", () => {
  // Motion and its reduced form read the motion policy's mark on the root (ADR-0412).
  const lines = MENU_MOTION_CSS.split("\n");
  const motion = lines.filter((line) => line.startsWith(":root:not([data-reduced-motion])")).join(
    "\n",
  );
  assertStringIncludes(motion, "nui-menu-enter var(--duration-slow) var(--ease-out-expo)");
  assertStringIncludes(motion, "nui-menu-exit var(--duration-swap) var(--ease-exit)");
  const reduced = lines.filter((line) => line.startsWith(":root[data-reduced-motion]")).join("\n");
  assertStringIncludes(reduced, "nui-menu-fade var(--duration-fast)");
  assert(!reduced.includes("scale("), "no scale with reduced motion");
  assert(!MENU_MOTION_CSS.includes("prefers-reduced-motion"));
  assertStringIncludes(MENU_MOTION_CSS, "scale(var(--scale-menu-enter))");
});

Deno.test("chrome geometry: the minimap's viewport is a quiet line and the find bar an island (V64, V67)", () => {
  assertStringIncludes(
    VISUAL_PASS_CSS,
    "border: 1px solid color-mix(in srgb, var(--foreground) 60%, transparent)",
  );
  assertStringIncludes(VISUAL_PASS_CSS, "background: transparent");
  assert(!VISUAL_PASS_CSS.includes("--selection"), "no blue frame");
  assertStringIncludes(VISUAL_PASS_CSS, ":root .nui-find-bar { min-height: var(--island-size);");
  assertStringIncludes(
    VISUAL_PASS_CSS,
    ":root .nui-find-bar__field { height: var(--island-control); }",
  );
});

Deno.test("chrome geometry: chrome rows read at 14/400 and a primary label at 14/600 (V76 to V78)", () => {
  assertStringIncludes(CHROME_TYPE_CSS, ".nui-sidebar-item__label");
  assertStringIncludes(CHROME_TYPE_CSS, ".nui-list-row__title");
  assertStringIncludes(CHROME_TYPE_CSS, "font-weight: 400");
  assertStringIncludes(CHROME_TYPE_CSS, '.nui-button[data-variant="default"]');
  assertStringIncludes(CHROME_TYPE_CSS, "font-weight: 600");
  assert(!CHROME_TYPE_CSS.includes("nui-toast__title"), "titles keep their weight");
});

Deno.test("chrome geometry: the hover fill is one step quieter in light (V81)", () => {
  assertStringIncludes(css, "--accent: #f1f0ed;");
});

Deno.test("chrome geometry: a flat menu inside a panel never replays its enter while the panel leaves", () => {
  assertStringIncludes(MENU_MOTION_CSS, ":root [data-menu-panel] .nui-menu { animation: none; }");
  assertStringIncludes(MENU_MOTION_CSS, "[data-menu-panel]:not([data-menu-closing])");
});

Deno.test("chrome geometry: the islands' details are the reference whiteboard's measured values (#1798)", () => {
  assertStringIncludes(KIT_AMENDMENTS_CSS, ISLAND_DETAILS_CSS);
  // The minimap's radii nest: island-padding inside radius-island, its map at radius-island-item.
  assertStringIncludes(ISLAND_DETAILS_CSS, ".nui-minimap { padding: var(--island-padding); }");
  assertStringIncludes(ISLAND_DETAILS_CSS, "border-radius: var(--radius-island-item)");
  // The zoom level is tabular text-small.
  assertStringIncludes(
    ISLAND_DETAILS_CSS,
    "font: var(--text-small) var(--font-sans); font-variant-numeric: tabular-nums;",
  );
  // The style popover: five 32 swatches 8 apart inside 12, so 216 wide.
  assertStringIncludes(ISLAND_DETAILS_CSS, "repeat(5, var(--swatch-lg)); gap: var(--space-2)");
  assertStringIncludes(
    ISLAND_DETAILS_CSS,
    "calc(var(--swatch-lg) * 5 + var(--space-2) * 4 + var(--space-3) * 2)",
  );
  assertEquals(32 * 5 + 8 * 4 + 12 * 2, 216);
  // Every value is a token: no pixel length in the rules but the 1 px hairline edge.
  assert(!/\b(?!1px)\d+px/.test(ISLAND_DETAILS_CSS), "tokens only");
});

Deno.test("chrome geometry: the board is the inset card under the strip, never full bleed (ADR-0462)", () => {
  // No amendment drops the workspace's gutter or the board panel's radius and lift.
  assert(!KIT_AMENDMENTS_CSS.includes('[data-surface="board"] { padding: 0'));
  assert(!KIT_AMENDMENTS_CSS.includes("> .nui-lifted { border-radius: 0"));
  // Search is centered on the window and keeps clear of the caption buttons, by tokens only.
  assertStringIncludes(TITLE_STRIP_CSS, "inset-inline: 0; margin: auto");
  assertStringIncludes(TITLE_STRIP_CSS, "var(--titlebar-inset-end)");
  assert(!/[0-9]px/.test(TITLE_STRIP_CSS), "tokens only");
  assert(KIT_AMENDMENTS_CSS.includes(TITLE_STRIP_CSS), "the strip is among the amendments");
});

Deno.test("chrome geometry: a toolbar cell with a chevron is the reference whiteboard's 44, its glyph off the edge (V50)", () => {
  assertStringIncludes(
    ISLAND_CSS,
    ':root .nui-context-toolbar__dropdown:not([data-label="shown"]) { gap: 0; padding-inline: var(--space-0-5); }',
  );
  // 2 + 24 glyph + 16 chevron + 2 = 44; a cell that shows its label keeps the kit's padding.
  const width = 2 * 2 + 24 + 16;
  assertEquals(width, 44);
});

Deno.test("chrome geometry: under forced colors the wrappers draw no outline and masked glyphs keep CanvasText", () => {
  assert(FORCED_COLORS_CSS.startsWith("@media (forced-colors: active) {"));
  assertStringIncludes(
    FORCED_COLORS_CSS,
    ":root :is(.nui-tool-rail, .nui-zoom-control, .nui-context-toolbar, .nui-board-actions) { border: 0; }",
  );
  // The minimap and a flyout are islands themselves, so they keep the kit's outline.
  assert(
    !FORCED_COLORS_CSS.includes(".nui-minimap") && !FORCED_COLORS_CSS.includes(".nui-tool-flyout"),
  );
  assertStringIncludes(
    FORCED_COLORS_CSS,
    "forced-color-adjust: none; --nui-header-icon-ink: CanvasText;",
  );
  assert(KIT_AMENDMENTS_CSS.includes(FORCED_COLORS_CSS));
  assert(!FORCED_COLORS_CSS.includes("!important"));
});

Deno.test("chrome geometry: the segmented thumb slides on duration-base and jumps under reduced motion (#1711)", () => {
  assertStringIncludes(
    SEGMENTED_THUMB_CSS,
    "transition: transform var(--duration-base) var(--ease-standard)",
  );
  // The control is the thumb's positioned parent from the first draw, before `data-thumb` is set.
  assertStringIncludes(
    SEGMENTED_THUMB_CSS,
    ":root .nui-segmented-control { position: relative; isolation: isolate; }",
  );
  // It moves only where motion is allowed, by the app's mark and the system's setting.
  assertStringIncludes(
    SEGMENTED_THUMB_CSS,
    ":root:not([data-reduced-motion]) .nui-segmented-control__thumb",
  );
  assertStringIncludes(SEGMENTED_THUMB_CSS, "@media (prefers-reduced-motion: reduce) {");
  // The active item drops its own fill only while the thumb is drawn, never its focus ring.
  assertStringIncludes(SEGMENTED_THUMB_CSS, '[data-state="active"] { background: transparent; }');
  assertStringIncludes(
    SEGMENTED_THUMB_CSS,
    '[data-state="active"]:not(:focus-visible) { box-shadow: none; }',
  );
  // The ring is the kit's one ring, never a hand-written inset one (ADR-0410).
  assert(!SEGMENTED_THUMB_CSS.includes("inset 0 0 0 var(--focus-ring-width)"));
  assertStringIncludes(
    SEGMENTED_THUMB_CSS,
    "@media (forced-colors: active) {\n  :root .nui-segmented-control__thumb { display: none; }",
  );
  assert(KIT_AMENDMENTS_CSS.includes(SEGMENTED_THUMB_CSS));
});

Deno.test("chrome geometry: a list flyout is flyout-width wide and opens level with its island (parity/rail/common.md)", () => {
  assertStringIncludes(
    FLYOUT_CSS,
    ':root .nui-tool-flyout[data-layout="list"] { width: var(--flyout-width); min-width: var(--flyout-width); max-width: var(--flyout-width); }',
  );
  // 240 wide: its 216 rows plus the flyout padding, 12 (`flyout-padding`), either side.
  assertEquals(SIZE_TOKENS["flyout-width"], 240);
  assertEquals(SIZE_TOKENS["flyout-width"] - 2 * 12, 216);
});

Deno.test("chrome geometry: a flyout of compact tiles is 184 wide, its cells 44 by 46 with 14 px labels (Frame)", () => {
  assertStringIncludes(
    FLYOUT_CSS,
    ':root :is(.nui-tool-flyout[data-tiles="compact"], [data-tool-rail][data-flyout-tiles="compact"] .nui-tool-flyout) { --nui-flyout-grid: var(--flyout-tiles-width); }',
  );
  assertStringIncludes(FLYOUT_CSS, "repeat(3, var(--tile-compact-width))");
  assertStringIncludes(FLYOUT_CSS, "height: var(--tile-compact-height)");
  assertStringIncludes(FLYOUT_CSS, "font: var(--text-small) var(--font-sans)");
  assertEquals(
    [
      SIZE_TOKENS["tile-compact-width"],
      SIZE_TOKENS["tile-compact-height"],
      SIZE_TOKENS["flyout-tiles-width"],
    ],
    [44, 46, 184],
  );
  // Three cells and the two gaps they spread by fill the flyout's 160 inner room.
  assertEquals(SIZE_TOKENS["flyout-tiles-width"] - 2 * 12, 160);
});

Deno.test("chrome geometry: a flyout swatch names its color in a bubble that the flyout does not clip", () => {
  // The bubble waits the rail's tooltip delay on hover, shows at once on the keyboard's focus, and
  // fades in; under reduced motion it keeps the delay and drops the fade.
  assertStringIncludes(
    FLYOUT_MOTION_CSS,
    ".nui-tool-flyout__swatch-cell:hover > .nui-tool-flyout__swatch-tip",
  );
  assertStringIncludes(FLYOUT_MOTION_CSS, "var(--duration-tooltip-delay) both");
  assertStringIncludes(
    FLYOUT_MOTION_CSS,
    ".nui-tool-flyout__swatch-cell:focus-visible > .nui-tool-flyout__swatch-tip",
  );
  assertStringIncludes(
    FLYOUT_MOTION_CSS,
    ":root[data-reduced-motion] .nui-tool-flyout__swatch-cell:is(:hover, :focus-visible)",
  );
  // A flyout holding swatches lets the bubble leave it, and the bubble is hidden at rest.
  assertStringIncludes(
    FLYOUT_CSS,
    ":root .nui-tool-flyout:has(.nui-tool-flyout__swatch-cell) { overflow: visible; }",
  );
  assertStringIncludes(FLYOUT_CSS, ".nui-tool-flyout__swatch-tip { visibility: hidden; }");
});

Deno.test("chrome geometry: an unavailable tool takes the one disabled look and no hover or press (#1715)", () => {
  // It stays a target (no pointer-events rule) and takes no hover fill, pressed fill or scale.
  assertStringIncludes(UNAVAILABLE_TOOL_CSS, '[data-unavailable="true"]');
  assertStringIncludes(
    UNAVAILABLE_TOOL_CSS,
    ':is(:hover, :active, [data-key-press="true"]) { background: transparent; scale: none; }',
  );
  assert(!UNAVAILABLE_TOOL_CSS.includes("pointer-events"), "it keeps the pointer");
  assert(!UNAVAILABLE_TOOL_CSS.includes("!important"));
  assert(KIT_AMENDMENTS_CSS.includes(UNAVAILABLE_TOOL_CSS));
  // Its content takes opacity-disabled with the other disabled tools.
  assertStringIncludes(DISABLED_CSS, '.nui-toolbar-button[data-unavailable="true"] > *');
});
