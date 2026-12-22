/**
 * @module
 * Tests of Align's popover (#1737, design specification 4.21): two rows of four glyph tiles, a
 * rule, then Tidy up, the Match rows and Remove overlaps as labeled rows; distribute dimmed with
 * its reason under three blocks and doing nothing when pressed; and the keyboard's steps through
 * the tiles and into the rows, for ordinary, edge and hostile positions.
 */
import "./frameStandIns.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { ALIGN_SECTION } from "../src/blocks/shared/sections.ts";
import { choiceRows } from "../src/blocks/selectionToolbar.ts";
import type { MenuRow } from "../src/blocks/shared/contract.ts";
import { ariaKeys, TileChoices, tileStep } from "../src/tileChoices.tsx";

/**
 * A block at rest.
 */
function block(id: string): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
}

/**
 * Align's rows for `count` selected blocks.
 */
function alignRows(count: number): readonly MenuRow[] {
  const control = ALIGN_SECTION.controls[0];
  const choices = control !== undefined && "choices" in control.action
    ? control.action.choices
    : [];
  const blocks = Array.from({ length: count }, (_, index) => block(`b${index}`));
  return choiceRows(choices, { blocks }, undefined);
}

/**
 * The popover drawn to markup for `count` blocks.
 */
function drawn(count: number): string {
  return renderToStaticMarkup(
    <TileChoices
      label="Align"
      rows={alignRows(count)}
      autoFocus={false}
      onChoose={() => {}}
      onClose={() => {}}
    />,
  );
}

Deno.test("align popover: two rows of four tiles, a rule, then the labeled rows", () => {
  const control = ALIGN_SECTION.controls[0];
  assert(control !== undefined && "choices" in control.action);
  assertEquals(control.action.shows, "tiles");
  const rows = alignRows(3);
  assertEquals(rows.filter((row) => row.listed !== true).map((row) => row.id), [
    "align.left",
    "align.center",
    "align.right",
    "distribute.horizontal",
    "align.top",
    "align.middle",
    "align.bottom",
    "distribute.vertical",
  ]);
  assertEquals(rows.filter((row) => row.listed === true).map((row) => row.label), [
    "Tidy up",
    "Match width",
    "Match height",
    "Match size",
    "Remove overlaps",
  ]);
  const html = drawn(3);
  assertStringIncludes(html, 'data-choice-tiles=""');
  assertStringIncludes(html, "grid-template-columns:repeat(4, var(--control-lg))");
  assertStringIncludes(html, "border-radius:var(--radius-island)");
  assertStringIncludes(html, "padding:var(--space-1)");
  assertEquals(html.match(/role="separator"/g)?.length, 1, "one rule");
  assertEquals(html.match(/height:var\(--control-md\)/g)?.length, 5, "five rows");
  assertEquals(html.match(/height:var\(--control-lg\)/g)?.length, 8, "eight tiles");
  assertEquals(html.match(/radius-island-item/g)?.length, 13, "every button at the item radius");
  // Only the first takes the keyboard's Tab; nothing is dimmed with three blocks.
  assertEquals(html.match(/tabindex="0"/g)?.length, 1);
  assertEquals(html.includes("aria-disabled"), false);
});

Deno.test("align popover: every tile names itself and its keys as aria-keyshortcuts writes them", () => {
  const html = drawn(3);
  // A name for a screen reader, and the key in the form that attribute takes: a plus between keys.
  for (
    const [name, keys] of [
      ["Align left", "Alt+A"],
      ["Align center", "Alt+H"],
      ["Align right", "Alt+D"],
      ["Distribute horizontally", "Alt+Shift+H"],
      ["Align top", "Alt+W"],
      ["Align middle", "Alt+V"],
      ["Align bottom", "Alt+S"],
      ["Distribute vertically", "Alt+Shift+V"],
    ] as const
  ) {
    assertStringIncludes(html, `aria-label="${name}"`);
    assertStringIncludes(html, `aria-keyshortcuts="${keys}"`);
  }
  // A space separates alternatives in that attribute, so no value holds one.
  assertEquals(/aria-keyshortcuts="[^"]* [^"]*"/.test(html), false);
});

Deno.test("align popover: keys read as aria-keyshortcuts, and hostile text reads as none", () => {
  assertEquals(ariaKeys("Alt A"), "Alt+A");
  assertEquals(ariaKeys("  Alt   Shift  V "), "Alt+Shift+V");
  assertEquals(ariaKeys("Alt+A"), "Alt+A");
  for (const value of [undefined, "", "   "]) assertEquals(ariaKeys(value), undefined);
  assertEquals(ariaKeys("__proto__ constructor"), "__proto__+constructor");
  assertEquals(ariaKeys("A ".repeat(50_000).trim())?.length, 99_999);
});

Deno.test("align popover: distribute under three blocks is dimmed with its reason and does nothing", () => {
  const rows = alignRows(2);
  const across = rows.find((row) => row.id === "distribute.horizontal");
  assert(across?.disabled !== undefined, "dimmed with two blocks");
  const html = drawn(2);
  assertStringIncludes(html, `data-tip-note="${across.disabled}"`);
  assertEquals(html.includes("title="), false, "the one tooltip, never a native title");
  assertEquals(html.match(/aria-disabled="true"/g)?.length, 2, "both distributes");
  assertStringIncludes(html, `aria-description="${across.disabled}"`);
  // The others stay as they are.
  const left = rows.find((row) => row.id === "align.left");
  assert(left !== undefined && left.disabled === undefined);
  assertStringIncludes(html, `data-tip="${left.label}"`);
});

Deno.test("align popover: the keyboard steps across, down into the rows and round again", () => {
  // Eight tiles, five rows.
  assertEquals(tileStep("ArrowRight", 3, 8, 5), 4, "across goes on to the next tile row");
  assertEquals(tileStep("ArrowRight", 7, 8, 5), 0, "and wraps round the tiles");
  assertEquals(tileStep("ArrowLeft", 0, 8, 5), 7);
  assertEquals(tileStep("ArrowDown", 1, 8, 5), 5, "down a tile row");
  assertEquals(tileStep("ArrowDown", 5, 8, 5), 8, "from the last tile row into the first row");
  assertEquals(tileStep("ArrowDown", 12, 8, 5), 0, "from the last row round to the first tile");
  assertEquals(tileStep("ArrowUp", 8, 8, 5), 7, "from the first row back to the tiles");
  assertEquals(tileStep("ArrowUp", 2, 8, 5), 12, "from the first tile row to the last row");
  assertEquals(tileStep("ArrowRight", 9, 8, 5), null, "a row takes no across");
  assertEquals([tileStep("Home", 10, 8, 5), tileStep("End", 1, 8, 5)], [0, 12]);
  // With no rows the tiles wrap down and up.
  assertEquals(tileStep("ArrowDown", 6, 8, 0), 2);
  assertEquals(tileStep("ArrowUp", 1, 8, 0), 5);
});

Deno.test("hostile: steps from nowhere, past the end or with nothing to step through are refused", () => {
  for (const at of [-1, 13, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(tileStep("ArrowDown", at, 8, 5), null, String(at));
  }
  assertEquals(tileStep("ArrowDown", 0, 0, 0), null);
  assertEquals(tileStep("Tab", 0, 8, 5), null);
  assertEquals(tileStep("__proto__", 0, 8, 5), null);
});
