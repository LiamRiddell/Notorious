/**
 * @module
 * The kit's ToolFlyout steps down a swatch grid by the columns its section names (#1800, the patch
 * in tools/kitPatches.ts): the sticky colors are drawn three to a row (ADR-0425), so Down moves
 * three; a section that names none, or names a value that is not a whole number from 1 to 8,
 * keeps the kit's five.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { Nui } from "../kit.ts";
import { SWATCH_HOVER_CSS } from "../module.ts";

/**
 * The swatch cells' `data-cols` for a swatches section of six colors with `cols`.
 */
function columnsDrawn(cols: unknown): string[] {
  const items = ["pink", "blue", "red", "green", "gray", "black"].map((name) => ({
    id: name,
    color: `palette-${name}`,
  }));
  const sections = JSON.stringify([{ kind: "swatches", label: "Colors", items, cols }]);
  const html = renderToStaticMarkup(<Nui.ToolFlyout sections={sections} />);
  return [...html.matchAll(/data-cols="([^"]*)"/g)].map((match) => match[1] ?? "");
}

Deno.test("kit flyout: a swatches section's columns are the ones it names", () => {
  assertEquals(new Set(columnsDrawn(3)), new Set(["3"]));
  assertEquals(new Set(columnsDrawn(1)), new Set(["1"]));
  assertEquals(new Set(columnsDrawn(8)), new Set(["8"]));
  // Down from the first of sixteen moves three, Up from the fourth back to the first.
  const cols = Array.from({ length: 16 }, () => 3);
  assertEquals(Nui.ToolFlyout.step("ArrowDown", 0, 16, cols), 3);
  assertEquals(Nui.ToolFlyout.step("ArrowUp", 3, 16, cols), 0);
  assertEquals(Nui.ToolFlyout.step("ArrowRight", 0, 16, cols), 1);
});

Deno.test("hostile: columns that are not a whole number from 1 to 8 keep the kit's five", () => {
  for (const cols of [0, 9, 2.5, -3, "3", Number.NaN, null, { valueOf: () => 3 }, undefined]) {
    assertEquals(new Set(columnsDrawn(cols)), new Set(["5"]), String(cols));
  }
});

Deno.test("kit flyout: a sticky swatch grows to scale-swatch-hover under the pointer over duration-fast (#1800)", () => {
  // The cell under the pointer scales the swatch inside it, never while less motion is asked for.
  assertStringIncludes(
    SWATCH_HOVER_CSS,
    ":root:not([data-reduced-motion]) .nui-tool-flyout__swatch-cell:hover:not(:disabled) .nui-tool-flyout__swatch",
  );
  assertStringIncludes(SWATCH_HOVER_CSS, "transform: scale(var(--scale-swatch-hover))");
  assertStringIncludes(SWATCH_HOVER_CSS, "transform var(--duration-fast) var(--ease-standard)");
  // A disabled cell does not grow, and every rule waits on the motion policy.
  for (const rule of SWATCH_HOVER_CSS.split("\n")) {
    assertStringIncludes(rule, ":root:not([data-reduced-motion])");
  }
});

/**
 * The swatch cells a flyout draws for colors named `names`, by their ids.
 */
function swatchCells(names: readonly string[]): string[] {
  const items = names.map((name) => ({ id: name, color: name }));
  const sections = JSON.stringify([{ kind: "swatches", label: "Colors", items }]);
  const html = renderToStaticMarkup(<Nui.ToolFlyout sections={sections} />);
  return [...html.matchAll(/ data-id="([^"]*)"/g)].map((match) => match[1] ?? "");
}

Deno.test("kit flyout: swatches named by a board color or a sticky paper are drawn (#2138 regression)", () => {
  // The sticky tool's swatches name the sixteen papers; a name the kit does not read is dropped,
  // which left the flyout with no colors at all.
  const papers = ["light_yellow", "dark_green", "black"].map((name) =>
    `board-sticky-${name.replaceAll("_", "-")}`
  );
  assertEquals(swatchCells(papers).length, 3);
  assertEquals(swatchCells(["board-color-pink", "board-color-light-yellow"]).length, 2);
});

Deno.test("hostile: a name that is no paper, no ink and no look-alike is dropped", () => {
  const names = [
    "board-sticky-light-yellow-ink",
    "board-sticky-a-b-c-d",
    "board-stіcky-pink",
    "Board-Sticky-pink; background: url(x)",
    "board-sticky-",
    "board-sticky-__proto__",
  ];
  assertEquals(swatchCells(names), []);
});
