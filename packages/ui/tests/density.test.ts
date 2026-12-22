import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { densityCss, ICON_SIZES, RADIUS, SIZE, SPACING, STROKE, TYPE } from "../module.ts";
import type { TypeStyle } from "../src/density.ts";
import { type PlainToken, readTokens } from "#token-specification";

/**
 * The kit's tokens.json, read directly rather than through the generator.
 */
const kit = readTokens(
  JSON.parse(await Deno.readTextFile(new URL("../tokens/tokens.json", import.meta.url))),
);

const px = (value: string | undefined): number => {
  assert(value !== undefined && /^\d+px$/.test(value), `"${value}" is not a whole px value`);
  return Number(value.slice(0, -2));
};

Deno.test("density: every type style matches tokens.json, in order", () => {
  const styles = kit.type;
  assertEquals(Object.keys(TYPE), styles.map((style) => style.name));
  const byName = new Map(Object.entries<TypeStyle>(TYPE));
  for (const token of styles) {
    const style = present(byName.get(token.name), token.name);
    assertEquals(style.family, token.family, token.name);
    assertEquals(style.fontSize, px(token.fontSize), token.name);
    assertEquals(style.lineHeight, px(token.lineHeight), token.name);
    assertEquals(style.fontWeight, token.fontWeight, token.name);
    assertEquals(style.letterSpacing, token.letterSpacing ?? null, token.name);
  }
});

Deno.test("density: every size, spacing, radius and stroke token matches tokens.json", () => {
  const families: readonly [string, Readonly<Record<string, number>>, readonly PlainToken[]][] = [
    ["size", SIZE, kit.size],
    ["spacing", SPACING, kit.spacing],
    ["radius", RADIUS, kit.radius],
    ["stroke", STROKE, kit.stroke],
  ];
  for (const [family, table, tokens] of families) {
    // Complete and in the file's order: nothing missing, nothing invented beside them.
    assertEquals(Object.keys(table), tokens.map((token) => token.name), family);
    for (const token of tokens) {
      assertEquals(table[token.name], px(token.value), `${family} ${token.name}`);
    }
  }
});

Deno.test("density: the title bar sizes from TITLEBAR.md are tokens", () => {
  assertEquals(SIZE["caption-button-width"], 46);
  assertEquals(SIZE["titlebar-inset-end"], SIZE["caption-button-width"] * 3);
  assertEquals(SIZE["tab-min-width"], 128);
  assertEquals(SIZE["tab-max-width"], 200);
  assertEquals(SPACING["space-12"], 48);
});

Deno.test("density: the asked-for sizes, 15 px text and 36 px buttons and inputs", () => {
  assertEquals(TYPE["text-body"].fontSize, 15);
  assertEquals(SIZE["control-md"], 36);
  assertEquals(ICON_SIZES, { xs: 14, sm: 16, md: 18, lg: 20, xl: 24 });
});

Deno.test("density: box sizes land on the 4 px grid, nothing reads below 12 px", () => {
  for (const [name, style] of Object.entries(TYPE)) {
    assertEquals(style.lineHeight % 4, 0, `${name} line height`);
    assert(style.fontSize >= 12, `${name} is below the 12 px floor`);
    assert(style.lineHeight >= style.fontSize, `${name} line is shorter than its text`);
  }
  for (const [name, value] of Object.entries(SIZE)) {
    // Three 46 px Windows caption buttons, and the 10 px glyph inside one.
    if (["titlebar-inset-end", "caption-button-width", "caption-glyph"].includes(name)) continue;
    // A selection handle is odd on purpose, the reference whiteboard's measured 11 growing to 13,
    // so its 1 px edge centers on a pixel (ADR-0418).
    if (["handle-size", "handle-size-hover"].includes(name)) continue;
    // The reference whiteboard's frame cell is 46 tall (parity/rail/frame.md), a measured value off
    // the grid.
    if (name === "tile-compact-height") continue;
    // The reference whiteboard's More tools panel is 450 wide (parity/rail/moreTools.md), a measured value off the grid.
    if (name === "tools-panel-width") continue;
    // The reference whiteboard's zoom card is 238 wide (ADR-0462), a measured value off the grid.
    if (name === "zoom-card-width") continue;
    // Line widths and the gaps between rings are strokes, not boxes (#1809).
    if (
      ["find-ring-width", "find-ring-width-current", "find-ring-gap", "peer-ring-gap"].includes(
        name,
      )
    ) {
      continue;
    }
    assertEquals(value % 2, 0, `${name} is odd`);
    // A sticky swatch is the reference whiteboard's 50, even but off the 4 px grid, as ADR-0425
    // records.
    if (!name.startsWith("icon-") && !["chip-md", "swatch-sticky"].includes(name)) {
      assertEquals(value % 4, 0, `${name} is off the grid`);
    }
  }
  assert(SIZE["control-sm"] >= SIZE["hit-target-min"]);
  assertEquals(SIZE["titlebar-inset-end"], 46 * 3);
});

Deno.test("density: the control scale rises in order", () => {
  const steps = ["control-sm", "control-md", "control-lg", "control-xl"] as const;
  for (let i = 1; i < steps.length; i++) {
    assert(SIZE[present(steps[i])] > SIZE[present(steps[i - 1])]);
  }
  const icons = Object.values(ICON_SIZES);
  assertEquals([...icons].sort((left, right) => left - right), icons);
});

Deno.test("density: the CSS carries every token once, in px", () => {
  const css = densityCss();
  assert(css.startsWith(":root {") && css.endsWith("}"));
  assertStringIncludes(css, "--control-md: 36px;");
  assertStringIncludes(css, "--text-body-size: 15px;");
  assertStringIncludes(css, "--text-body-line: 24px;");
  assertStringIncludes(css, "--text-body: 400 15px/24px;");
  assertStringIncludes(css, "--text-display-tracking: -0.025em;");
  assertStringIncludes(css, "--text-body-tracking: normal;");
  assertStringIncludes(css, "--radius-full: 9999px;");
  const names = [...css.matchAll(/--([a-z0-9-]+):/g)].map((match) => match[1]);
  assertEquals(new Set(names).size, names.length, "a custom property is written twice");
  const expected = Object.keys(SIZE).length + Object.keys(SPACING).length +
    Object.keys(RADIUS).length + Object.keys(STROKE).length + Object.keys(TYPE).length * 5;
  assertEquals(names.length, expected);
  assert(!/undefined|NaN|null|\[object/.test(css));
});

Deno.test("density: hostile: the tables are frozen and inherited names find nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const table of [TYPE, SIZE, SPACING, RADIUS, STROKE, ICON_SIZES, ...Object.values(TYPE)]) {
      assert(Object.isFrozen(table));
      for (const word of PROTOTYPE_WORDS) {
        assert(!Object.prototype.hasOwnProperty.call(table, word), word);
      }
    }
    // Writing to a frozen table is refused rather than changing a size.
    assertEquals(Reflect.set(SIZE, "control-md", 1), false);
    assertEquals(SIZE["control-md"], 36);
  });
});
