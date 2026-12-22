/**
 * @module
 * Tests for the selection blue (src/selection.ts): the kit's selection tokens, which the page
 * takes as they are, and their contrast against the grounds a selection, a focus ring or a label
 * is drawn on; the one token of Notorious's own, the tint, and the CSS that declares it with the
 * two scopes; that the CSS never declares the kit's tokens again (#1176); and the contrast
 * helpers given hostile input.
 */
import { contrastRatio, relativeLuminance } from "@notorious/common";
import {
  assert,
  assertAlmostEquals,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import {
  BOARD_ITEM_EDGE,
  BOARD_TEXT_SELECTION,
  color,
  FLYOUT_CURRENT_LABEL,
  SELECTION_COLORS,
  SELECTION_SCOPE,
  SELECTION_TOOLS,
  selectionCss,
  STICKY_PAPER,
  THEMES,
  tokensCss,
} from "../module.ts";

/**
 * The kit's selection tokens, which `selectionCss()` must never declare.
 */
const KIT_SELECTION = ["selection", "selection-foreground", "selection-soft"] as const;

/**
 * Every declaration of a custom property in a style sheet, as name and value, in order.
 */
function declarationsIn(css: string): Array<readonly [string, string]> {
  return [...css.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [
    match[1] ?? "",
    (match[2] ?? "").trim(),
  ]);
}

Deno.test("selection: the kit's selection line is 3:1 or better on every ground it is drawn on", () => {
  for (const theme of THEMES) {
    for (const ground of ["card", "canvas", "canvas-frame", "background"] as const) {
      const ratio = contrastRatio(color("selection", theme), color(ground, theme));
      assert(ratio >= 3, `selection on ${ground} in ${theme}: ${ratio.toFixed(2)}`);
    }
  }
});

Deno.test("selection: a focus ring on the current sidebar row is 3:1 or better (#1176)", () => {
  for (const theme of THEMES) {
    const ring = color("ring", theme);
    assertEquals(ring, color("selection", theme), `ring is the selection in ${theme}`);
    const ratio = contrastRatio(ring, color("sidebar-accent", theme));
    assert(ratio >= 3, `ring on sidebar-accent in ${theme}: ${ratio.toFixed(2)}`);
  }
});

Deno.test("selection: a label on a selection fill is text, 4.5:1 or better (#1176)", () => {
  for (const theme of THEMES) {
    const ratio = contrastRatio(color("selection-foreground", theme), color("selection", theme));
    assert(ratio >= 4.5, `selection-foreground on selection in ${theme}: ${ratio.toFixed(2)}`);
  }
  // The white the page once drew on the light blue was under it.
  assert(contrastRatio("#ffffff", "#0c8ce9") < 4.5);
});

Deno.test("selection: the active tool's icon on its soft ground is 3:1 or better", () => {
  for (const theme of THEMES) {
    const ratio = contrastRatio(color("selection", theme), color("selection-soft", theme));
    assert(ratio >= 3, `selection on selection-soft in ${theme}: ${ratio.toFixed(2)}`);
  }
});

Deno.test("selection: the blue is the reference whiteboard's measured blue, never the kit's signal orange", () => {
  assertEquals(color("selection", "light"), "#3859ff");
  assertEquals(color("selection", "dark"), "#6b84ff");
  for (const theme of THEMES) {
    for (const token of ["selection", "selection-soft"] as const) {
      assert(color(token, theme) !== color("signal", theme), `${token} in ${theme}`);
    }
    // Blue: the blue channel is the largest.
    const value = Number.parseInt(color("selection", theme).slice(1), 16);
    assert((value & 255) > ((value >> 16) & 255) && (value & 255) > ((value >> 8) & 255));
  }
});

Deno.test("selection: the reference whiteboard's blue holds 5:1 on white in light and on the dark canvas in dark", () => {
  assert(contrastRatio(color("selection", "light"), "#ffffff") >= 5);
  assert(contrastRatio(color("selection", "dark"), color("canvas", "dark")) >= 5);
});

Deno.test("selection: the tint is the kit's selection blue, translucent", () => {
  for (const theme of THEMES) {
    const tint = SELECTION_COLORS[theme]["selection-tint"];
    const parts = /^rgba\((\d+), (\d+), (\d+), (0\.\d+)\)$/.exec(tint);
    assert(parts !== null, `the tint in ${theme} is an rgba color: ${tint}`);
    const hex = `#${
      parts.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, "0")).join("")
    }`;
    assertEquals(hex, color("selection", theme), `the tint's color in ${theme}`);
    const alpha = Number(parts[4]);
    assert(alpha > 0 && alpha < 0.5, `the tint's alpha in ${theme}: ${alpha}`);
  }
});

Deno.test("selection: the CSS declares the tint in both themes and the two scopes", () => {
  const css = selectionCss();
  for (const theme of THEMES) {
    assertStringIncludes(css, `--selection-tint: ${SELECTION_COLORS[theme]["selection-tint"]};`);
  }
  assertStringIncludes(css, `:root, [data-theme="light"] {`);
  assertStringIncludes(css, `[data-theme="dark"] {`);
  assertStringIncludes(css, `[${SELECTION_SCOPE}] {\n  --ring: var(--selection);`);
  assertStringIncludes(css, "--selection-halo: var(--selection-tint);");
  assertStringIncludes(css, `.nui-toolbar[${SELECTION_TOOLS}] {`);
  assertStringIncludes(css, "--nui-toolbar-active-bg: var(--selection-soft);");
  assertStringIncludes(css, "--nui-toolbar-active-fg: var(--selection);");
  assert(!css.includes("prefers-color-scheme"), "no theme media query unless asked");
});

Deno.test("selection: a chosen flyout row's label is text, 4.5:1 or better on its ground (#1396)", () => {
  for (const theme of THEMES) {
    const ground = color("selection-soft", theme);
    const label = contrastRatio(color("foreground", theme), ground);
    assert(label >= 4.5, `foreground on selection-soft in ${theme}: ${label.toFixed(2)}`);
  }
  // The blue the label inherited from its row is enough for the glyph but not for words.
  const blue = contrastRatio(color("selection", "light"), color("selection-soft", "light"));
  assert(blue >= 3 && blue < 4.5, `selection on selection-soft in light: ${blue.toFixed(2)}`);
});

Deno.test("selection: the CSS draws the chosen flyout row's label in foreground, glyph left blue", () => {
  for (const options of [{}, { followSystem: true }, { followSystem: false }]) {
    const css = selectionCss(options);
    assertStringIncludes(css, `${FLYOUT_CURRENT_LABEL} { color: var(--foreground); }\n`);
    // A contrast theme draws the row in SelectedItemText; the label takes it, as the shortcut does.
    assertStringIncludes(
      css,
      `@media (forced-colors: active) {\n  ${FLYOUT_CURRENT_LABEL} { color: inherit; }\n}\n`,
    );
    // Only the label: the row, its glyph and a tile keep the kit's own colors.
    assert(!css.includes("__row-icon"), "the glyph stays in selection");
    assert(!css.includes("__tile"), "a tile's caption is the kit's already");
    assertEquals(css.split(FLYOUT_CURRENT_LABEL).length - 1, 2, "the rule and its contrast form");
  }
});

Deno.test("selection: the flyout rule stands only while the synced kit lacks it (#1396)", async () => {
  // The design system draws the label itself from version 1793609075-57df. Once that build is
  // synced, this rule is a second copy: delete FLYOUT_LABEL from selection.ts and this test.
  const kit = await Deno.readTextFile(new URL("../src/kit/bundle.css", import.meta.url));
  const kitDrawsIt = kit.includes(FLYOUT_CURRENT_LABEL);
  const pageDrawsIt = selectionCss().includes(FLYOUT_CURRENT_LABEL);
  assert(kitDrawsIt !== pageDrawsIt, "the kit now draws the label: remove the page's rule");
  // The kit still colors the current row, and so its label, in selection.
  const rows = kit.replaceAll("\r\n", "\n");
  assertStringIncludes(rows, '.nui-tool-flyout__row[data-current="true"] {\n');
  assertStringIncludes(rows, "  background: var(--selection-soft);\n  color: var(--selection);\n");
});

Deno.test("selection: the flyout rule cannot end the page's style element or another rule", () => {
  assert(!/[<>;{}]/.test(FLYOUT_CURRENT_LABEL), FLYOUT_CURRENT_LABEL);
  for (const options of [{}, { followSystem: true }]) {
    const css = selectionCss(options);
    assert(!css.toLowerCase().includes("</style"), "no closing style tag");
    // Every rule the CSS opens it closes, so the kit's sheet after it starts at the top level.
    assertEquals(css.split("{").length, css.split("}").length, "balanced braces");
  }
});

Deno.test("selection: the CSS never declares the kit's selection tokens again (#1176)", () => {
  for (const options of [{}, { followSystem: true }, { followSystem: false }]) {
    const names = declarationsIn(selectionCss(options)).map(([name]) => name);
    for (const token of KIT_SELECTION) {
      assert(!names.includes(token), `--${token} declared with ${JSON.stringify(options)}`);
    }
    // Only the tint and the scopes' pointers are declared.
    const own = new Set(["selection-tint", "ring", "selection-halo"]);
    const extra = names.filter((name) => !own.has(name) && !name.startsWith("nui-toolbar-"));
    assertEquals(extra, [], `unexpected declarations with ${JSON.stringify(options)}`);
  }
});

Deno.test("selection: the kit's tokens followed by this CSS leave the kit's selection values", () => {
  // The last declaration of each name wins on :root; with the kit first, every kit selection
  // token is declared only by the kit, in its own value for each theme.
  const page = tokensCss({ followSystem: true }) + selectionCss({ followSystem: true });
  for (const token of KIT_SELECTION) {
    const values = declarationsIn(page).filter(([name]) => name === token).map(([, value]) =>
      value
    );
    assert(values.length > 0, `--${token} is declared by the kit`);
    for (const value of values) {
      assert(
        THEMES.some((theme) => color(token, theme) === value),
        `--${token}: ${value} is a kit value`,
      );
    }
  }
});

Deno.test("selection: following the system adds the dark tint under a media query only", () => {
  const css = selectionCss({ followSystem: true });
  const media = css.match(/@media \(prefers-color-scheme: dark\) \{[\s\S]*?\n\}\n/)?.[0] ?? "";
  assertStringIncludes(media, `:root:not([data-theme="light"]) {`);
  assertStringIncludes(media, `--selection-tint: ${SELECTION_COLORS.dark["selection-tint"]};`);
  assertEquals(css.replace(media, ""), selectionCss());
});

Deno.test("selection: the kit's ring points at the selection, as the board's scope does", () => {
  assertStringIncludes(tokensCss(), "--ring: var(--selection);");
  assertEquals(color("ring", "dark"), "#6b84ff");
  assertEquals(color("ring", "light"), color("selection", "light"));
  const css = selectionCss({ followSystem: true });
  const ringLines = css.split("\n").filter((line) => line.includes("--ring:"));
  assertEquals(ringLines, ["  --ring: var(--selection);"]);
});

Deno.test("selection: no value can end its declaration or open a rule", () => {
  for (const theme of THEMES) {
    for (const value of Object.values(SELECTION_COLORS[theme])) {
      assert(!/[;{}<]/.test(value), value);
    }
  }
});

Deno.test("selection: the tables hold no prototype names", () => {
  for (const theme of THEMES) {
    for (const word of PROTOTYPE_WORDS) {
      assert(!Object.hasOwn(SELECTION_COLORS[theme], word), `${word} in ${theme}`);
    }
  }
});

Deno.test("selection: the CSS refuses anything but an options object", () => {
  for (const value of [null, 1, "dark", true]) {
    // Called as plain JavaScript would call it, with whatever it is given.
    assertThrows(
      () => Reflect.apply(selectionCss, undefined, [value]),
      ArgumentError,
      "options object",
    );
  }
  assertEquals(selectionCss(undefined), selectionCss());
});

Deno.test("selection: contrast is 21:1 for black on white, 1:1 for a color on itself", () => {
  assertAlmostEquals(contrastRatio("#000000", "#ffffff"), 21, 1e-9);
  assertAlmostEquals(contrastRatio("#ffffff", "#000000"), 21, 1e-9);
  assertEquals(contrastRatio("#0b84dd", "#0B84DD"), 1);
  assertEquals(relativeLuminance("#000000"), 0);
  assertEquals(relativeLuminance("#ffffff"), 1);
});

Deno.test("selection: contrast refuses anything that is not a six digit hex color", async () => {
  const hostile = [
    ...TEXT_EDGES,
    ...PROTOTYPE_WORDS,
    "#fff",
    "#0b84ddff",
    "0b84dd",
    "#0b84dd ",
    // A full-width zero, a look-alike of the digit.
    "#０b84dd",
    "rgb(0, 0, 0)",
    "javascript:alert(1)",
  ];
  await expectPrototypeUntouched(() => {
    for (const [index, value] of [...hostile, ...VALUE_EDGES].entries()) {
      const what = `hostile value ${index}`;
      assert(Number.isNaN(relativeLuminance(value)), what);
      assert(Number.isNaN(contrastRatio(value, "#ffffff")), what);
      assert(Number.isNaN(contrastRatio("#ffffff", value)), what);
    }
  });
});

Deno.test("selection: the tables cannot be changed", () => {
  assert(Object.isFrozen(SELECTION_COLORS));
  for (const theme of THEMES) assert(Object.isFrozen(SELECTION_COLORS[theme]));
});

Deno.test("selection css: a selected or edited board card keeps one 1 px edge (ADR-0418)", () => {
  const css = selectionCss();
  assertStringIncludes(css, BOARD_ITEM_EDGE);
  // Scoped to the board, so menus and panels keep the kit's selected look.
  assertStringIncludes(BOARD_ITEM_EDGE, `[${SELECTION_SCOPE}] .nui-item[data-selected="true"]`);
  assertStringIncludes(BOARD_ITEM_EDGE, `[${SELECTION_SCOPE}] .nui-item[data-editing="true"]`);
  assertStringIncludes(BOARD_ITEM_EDGE, "box-shadow: none;");
  // Every card on the board, selected or not, sits flat with no shadow, as the reference
  // whiteboard's measured cards.
  assertStringIncludes(BOARD_ITEM_EDGE, `[${SELECTION_SCOPE}] .nui-item,`);
  assertEquals(BOARD_ITEM_EDGE.includes("selection-halo"), false, "no halo outside the edge");
});

Deno.test("selection css: selected text on the board is translucent text-selection (#1809)", () => {
  const css = selectionCss({ followSystem: true });
  assertStringIncludes(css, BOARD_TEXT_SELECTION);
  assertStringIncludes(BOARD_TEXT_SELECTION, "background: var(--text-selection);");
  // Every rule is scoped to the board, so the app's inputs keep the kit's selection-soft.
  for (const selector of BOARD_TEXT_SELECTION.split("{")[0]?.split(",") ?? []) {
    assertStringIncludes(selector.trim(), `[${SELECTION_SCOPE}]`);
  }
  // Translucent in both themes, so the fill under it shows through.
  for (const theme of THEMES) {
    assertStringIncludes(color("text-selection", theme), "rgba(", theme);
  }
});

/**
 * A color as red, green and blue, 0 to 255, from `#rrggbb`.
 */
function channels(hex: string): readonly [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * The paper with `rgba(red, green, blue, alpha)` laid over it, as `#rrggbb`: what a selected
 * letter's ground looks like on the board.
 */
function laidOver(paper: string, translucent: string): string {
  const match = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(translucent);
  assert(match !== null, `an rgba color, not ${translucent}`);
  const alpha = Number(match[4]);
  const top = [Number(match[1]), Number(match[2]), Number(match[3])];
  const mixed = channels(paper).map((under, at) =>
    Math.round(under * (1 - alpha) + (top[at] ?? 0) * alpha)
  );
  return `#${mixed.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

Deno.test("selection: selected text keeps 4.5:1 on every sticky color in both themes (#1914, E4)", () => {
  let checked = 0;
  for (const theme of THEMES) {
    const selected = color("text-selection", theme);
    for (const [name, swatch] of Object.entries(STICKY_PAPER[theme])) {
      const ground = laidOver(swatch.fill, selected);
      const ratio = contrastRatio(swatch.ink, ground);
      assert(ratio >= 4.5, `${name} ink on its selected paper in ${theme}: ${ratio.toFixed(2)}`);
      checked++;
    }
  }
  assertEquals(checked, 32, "16 colors in 2 themes");
});

Deno.test("selection: laying a translucent color over a paper refuses anything else (#1914)", () => {
  assertThrows(() => laidOver("#ffffff", "red"));
  assertThrows(() => laidOver("#ffffff", "rgba(0, 0, 0)"));
  assertEquals(laidOver("#ffffff", "rgba(0, 0, 0, 1)"), "#000000");
  assertEquals(laidOver("#ffffff", "rgba(0, 0, 0, 0)"), "#ffffff");
});
