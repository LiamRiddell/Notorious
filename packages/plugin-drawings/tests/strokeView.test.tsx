/**
 * @module
 * The drawing's view (#167, ADR-0106, ADR-0390): its add tool is the rail's Pen slot (P), whose
 * flyout holds the pen, the highlighter on Shift+P, the erasers (E) and the lasso, then the Smart
 * drawing row; a line takes the pen's preset as its style; it has no text to edit; its toolbar is
 * its ink, its width and its tool, Group and Lock; its card fills the line's outline in its ink at
 * its tool's opacity, in both themes. Hostile: a remembered choice no build knows draws with the
 * pen, and a drawing with no points or odd sizes draws no broken path.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { ERASER, GROUP_SECTION, LASSO, LOCK_SECTION, PRECISE_ERASER } from "@notorious/app/plugin";
import { STROKE } from "../model.ts";
import { PEN_CHOICES } from "../src/penChoices.ts";
import { StrokeCard } from "../src/strokeCard.tsx";
import { strokeOutlinePath } from "../src/strokeOutline.ts";
import { STROKE_VIEW } from "../src/strokeView.ts";

/**
 * A drawing of a level line 100 units long, 4 wide, with `fields` over it.
 */
function drawing(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "d1",
    kind: "stroke",
    x: 0,
    y: 0,
    w: 104,
    h: 12,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: { pen: "pen", borderWidth: 4 },
    points: [2, 10, 0.5, 102, 10, 0.5],
    ...fields,
  };
}

Deno.test("stroke view: the Pen slot on P, with Smart drawing and the pen's presets", () => {
  assertEquals(STROKE_VIEW.kind, "stroke");
  assert(STROKE_VIEW.definition === STROKE);
  assertEquals([STROKE_VIEW.editing, STROKE_VIEW.opens], [null, null]);
  assertEquals(STROKE_VIEW.makes, []);
  const tool = STROKE_VIEW.tool;
  assert(tool !== null);
  assertEquals([tool.key, tool.railPlace, tool.icon, tool.label], [
    "P",
    5,
    "pen-line",
    "Create freehand drawings",
  ]);
  assertEquals([tool.smart, tool.presets], ["Smart drawing", true]);
  assert(tool.variants === PEN_CHOICES);
  assertEquals(tool.addStyle?.("pen"), { pen: "pen", borderWidth: 4 });
  assertEquals(tool.addStyle?.("highlighter")?.pen, "highlighter");
});

Deno.test("stroke view: the flyout holds the pen, the highlighter on Shift+P, the erasers and the lasso", () => {
  assertEquals(PEN_CHOICES.map((choice) => [choice.id, choice.key, choice.tool]), [
    ["pen", undefined, undefined],
    ["highlighter", "Shift+P", undefined],
    // The eraser is a tool of its own in the same flyout (#201), its ids the app's.
    [ERASER, "E", "erase"],
    [PRECISE_ERASER, undefined, "erase"],
    // So is the lasso, on Shift+L (#169, #1899).
    [LASSO, "Shift+L", "lasso"],
  ]);
  assertEquals(PEN_CHOICES.map((choice) => choice.label), [
    "Pen",
    "Highlighter",
    "Eraser",
    "Precision eraser",
    "Lasso",
  ]);
  assert(Object.isFrozen(PEN_CHOICES));
});

Deno.test("hostile: a remembered choice no build knows draws with the pen", () => {
  for (const word of [...PROTOTYPE_WORDS, "marker", "", undefined]) {
    assertEquals(STROKE_VIEW.tool?.addStyle?.(word), { pen: "pen", borderWidth: 4 }, String(word));
  }
});

Deno.test("stroke view: its toolbar is its tool, ink, width and opacity, then Group and Lock", () => {
  const ids = STROKE_VIEW.toolbar.map((section) => section.id);
  assertEquals(ids[0], "stroke.tool");
  assert(ids.includes("stroke.opacity"), ids.join());
  assert(ids.includes(GROUP_SECTION.id) && ids.includes(LOCK_SECTION.id), ids.join());
  assertEquals(ids.at(-3), GROUP_SECTION.id);
});

Deno.test("stroke view: the card fills the line's outline in its ink, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <StrokeCard block={drawing()} results={[]} />
      </div>,
    );
    assertStringIncludes(html, "data-stroke-card");
    assertStringIncludes(html, "pointer-events:none");
    assertStringIncludes(html, `d="${strokeOutlinePath(drawing())}"`);
    assertStringIncludes(html, 'fill-opacity="1"');
  }
  const highlight = renderToStaticMarkup(
    <StrokeCard
      block={drawing({ style: { pen: "highlighter", border: "#ffcc00", borderWidth: 16 } })}
      results={[]}
    />,
  );
  assertStringIncludes(highlight, 'fill-opacity="0.35"');
  assertStringIncludes(highlight, "#ffcc00");
});

Deno.test("hostile: no points and odd sizes draw no broken path", () => {
  const { points: _points, ...bare } = drawing();
  assertEquals(strokeOutlinePath(bare), "");
  for (const side of [Number.NaN, -4, Number.POSITIVE_INFINITY]) {
    const html = renderToStaticMarkup(
      <StrokeCard block={drawing({ w: side, h: side })} results={[]} />,
    );
    assertFalse(html.includes("NaN"), html);
    assertFalse(html.includes("Infinity"), html);
  }
});
