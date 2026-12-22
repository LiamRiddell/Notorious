/**
 * @module
 * Tests for the everyday run's plan (#1379): the board's place on the page learned from a
 * placement or a kept camera maps board points back to the page, each step's check passes what
 * the step meant and names what it did not (a block that did not move, moved twice, was resized
 * from the wrong corner or holds other text), and the planned blocks stay apart and on screen
 * through every move and resize.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { NUMERIC_EDGES, present } from "#test-kit";
import type { AppSnapshot, BlockRecord } from "../../smoke/boardSnapshot.ts";
import {
  BLOCK_PLANS,
  centerOf,
  cornerOf,
  editedText,
  grewProblem,
  LAST_EDIT,
  madeProblem,
  MOVE,
  movedProblem,
  newBlock,
  NOTE_EDIT,
  pageOf,
  RESIZE,
  shifted,
  STEP_TOLERANCE,
  TOGETHER,
  toolSelectors,
  typedText,
  viewFromCamera,
  viewFromPlacement,
  withText,
} from "../../smoke/everydayPlan.ts";

const NOTE: BlockRecord = {
  id: "b1",
  kind: "note",
  text: "Milk\nBread",
  x: 2,
  y: -22,
  w: 320,
  h: 180,
};

Deno.test("everyday plan: a placement teaches where the board is on the page", () => {
  const view = viewFromPlacement({ x: 250, y: 200 }, NOTE, 1);
  assertEquals(view, { left: 88, top: 132, zoom: 1 });
  assertEquals(pageOf(view, centerOf(NOTE)), { x: 250, y: 200 });
  assertEquals(pageOf(view, cornerOf(NOTE)), { x: 410, y: 290 });
});

Deno.test("everyday plan: a kept camera is the board point at the canvas's middle", () => {
  const canvas = { x: 8, y: 52, width: 1028, height: 728 };
  const view = viewFromCamera({ x: 434, y: 284, zoom: 1 }, canvas);
  assertEquals(pageOf(view, { x: 162, y: 68 }), { x: 250, y: 200 }, "as seen on the built app");
  const zoomed = viewFromCamera({ x: 434, y: 444, zoom: 1.25 }, canvas);
  assertEquals(pageOf(zoomed, { x: 434, y: 444 }), { x: 522, y: 416 });
  assertEquals(pageOf(zoomed, { x: 534, y: 444 }), { x: 647, y: 416 });
});

Deno.test("everyday plan: a block made with the text typed passes; another kind or text fails", () => {
  assertEquals(madeProblem(NOTE, "note", "Milk\nBread"), null);
  assertStringIncludes(madeProblem(NOTE, "sticky", "Milk\nBread") ?? "", "a sticky was made");
  assertStringIncludes(madeProblem(NOTE, "note", "Milk\nBrea") ?? "", '"Milk\\nBrea"');
  assertStringIncludes(madeProblem(NOTE, "note", "M\u0456lk\nBread") ?? "", "holds");
});

Deno.test("everyday plan: a move is checked against the drag, at the zoom", () => {
  const moved = { ...NOTE, x: NOTE.x + 40, y: NOTE.y + 30 };
  assertEquals(movedProblem(NOTE, moved, MOVE, 1), null);
  const zoomed = { ...NOTE, x: NOTE.x + 32, y: NOTE.y + 24 };
  assertEquals(movedProblem(NOTE, zoomed, MOVE, 1.25), null);
  const edge = { ...moved, x: moved.x + STEP_TOLERANCE };
  assertEquals(movedProblem(NOTE, edge, MOVE, 1), null, "a pixel of rounding is allowed");
  assertStringIncludes(movedProblem(NOTE, NOTE, MOVE, 1) ?? "", "not to (42, 8)");
  const twice = { ...NOTE, x: NOTE.x + 80, y: NOTE.y + 60 };
  assert(movedProblem(NOTE, twice, MOVE, 1) !== null, "a move applied twice");
  const resized = { ...moved, w: NOTE.w + 10 };
  assert(movedProblem(NOTE, resized, MOVE, 1) !== null, "a move keeps the size");
});

Deno.test("everyday plan: a resize grows from the bottom right corner", () => {
  const grown = { ...NOTE, w: NOTE.w + 40, h: NOTE.h + 30 };
  assertEquals(grewProblem(NOTE, grown, RESIZE, 1), null);
  const square = { ...NOTE, w: 200, h: 200 };
  const kept = { ...square, w: 240, h: 240 };
  assertEquals(grewProblem(square, kept, RESIZE, 1), null, "a kind that keeps its proportions");
  const fromTopLeft = { ...grown, x: NOTE.x - 40 };
  assert(grewProblem(NOTE, fromTopLeft, RESIZE, 1) !== null, "the top left corner stays");
  assert(grewProblem(NOTE, NOTE, RESIZE, 1) !== null, "nothing grew");
  const shrunk = { ...NOTE, w: NOTE.w + 40, h: NOTE.h - 10 };
  assert(grewProblem(NOTE, shrunk, RESIZE, 1) !== null, "the height must grow");
});

Deno.test("everyday plan: a number that is not finite never passes a check", () => {
  for (const edge of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))) {
    const broken = { ...NOTE, x: edge };
    assert(movedProblem(NOTE, broken, MOVE, 1) !== null, String(edge));
    assert(grewProblem(NOTE, { ...broken, w: NOTE.w + 40, h: NOTE.h + 30 }, RESIZE, 1) !== null);
    assert(movedProblem(NOTE, { ...NOTE, x: NOTE.x + 40, y: NOTE.y + 30 }, MOVE, edge) !== null);
  }
});

Deno.test("everyday plan: the block a step made is the one new block, else none", () => {
  const sticky = { ...NOTE, id: "b2", kind: "sticky" };
  assertEquals(newBlock([NOTE, sticky], new Set(["b1"])), sticky);
  assertEquals(newBlock([NOTE], new Set(["b1"])), null, "nothing new yet");
  assertEquals(newBlock([NOTE, sticky], new Set()), null, "two new is not one made");
  assertEquals(newBlock([], new Set(["__proto__", "constructor"])), null);
});

Deno.test("everyday plan: the text typed and edited is the text expected", () => {
  assertEquals(typedText(present(BLOCK_PLANS[0], "the note's plan")), "Milk\nBread");
  assertEquals(editedText("Milk\nBread"), `Milk\nBread\n${NOTE_EDIT}`);
});

Deno.test("everyday plan: an edit not waited for is expected on its block alone", () => {
  const sticky = { ...NOTE, id: "b2", kind: "sticky", text: "Call" };
  const left: AppSnapshot = {
    vault: { id: "V", name: "Everyday", path: "C:\\run" },
    board: "B",
    entries: [],
    blocks: [NOTE, sticky],
    camera: null,
  };
  const expected = withText(left, "b2", `Call${LAST_EDIT}`);
  assertEquals(expected.blocks.map((block) => block.text), ["Milk\nBread", `Call${LAST_EDIT}`]);
  assertEquals(left.blocks[1]?.text, "Call", "what was left is not changed");
  assertEquals(withText(left, "missing", "x").blocks, left.blocks);
});

/**
 * Where each planned block sits, in page pixels from the canvas's top left, at 100% after it is
 * placed, moved and resized on its own and moved with the others.
 */
function plannedBounds(): { x: number; y: number; w: number; h: number }[] {
  const sizes: Record<string, { w: number; h: number }> = {
    note: { w: 320, h: 180 },
    sticky: { w: 200, h: 200 },
  };
  return BLOCK_PLANS.map((plan) => {
    const size = plan.drawTo === null
      ? present(sizes[plan.kind], plan.kind)
      : { w: plan.drawTo.x - plan.place.x, h: plan.drawTo.y - plan.place.y };
    const start = plan.drawTo === null
      ? { x: plan.place.x - size.w / 2, y: plan.place.y - size.h / 2 }
      : plan.place;
    const at = shifted(shifted(start, MOVE), TOGETHER);
    return { x: at.x, y: at.y, w: size.w + RESIZE.x * 2, h: size.h + RESIZE.y * 2 };
  });
}

Deno.test("everyday plan: the planned blocks stay apart and inside the first window", () => {
  // The app's first window is 1044 by 788; its canvas, inside the frame, about 1028 by 728,
  // with the tool rail over its first 70 pixels. Sizes are doubled so a kind that keeps its
  // proportions has room too.
  const bounds = plannedBounds();
  for (const box of bounds) {
    assert(box.x >= 70 && box.y >= 0, JSON.stringify(box));
    assert(box.x + box.w <= 1028 && box.y + box.h <= 728, JSON.stringify(box));
  }
  for (const [index, box] of bounds.entries()) {
    for (const other of bounds.slice(index + 1)) {
      const apart = box.x + box.w <= other.x || other.x + other.w <= box.x ||
        box.y + box.h <= other.y || other.y + other.h <= box.y;
      assert(apart, `${JSON.stringify(box)} meets ${JSON.stringify(other)}`);
    }
  }
});

Deno.test("everyday plan: a tool is pressed on the rail, or armed from the More tools panel", () => {
  const note = toolSelectors("note");
  assertEquals(note.slot, '[data-slot="tool-rail"] button[data-tool="note"]');
  assertEquals(note.more, '[data-slot="tool-rail"] [data-more]');
  assertEquals(note.row, '[data-tool-row="note"] .nui-tools-row__pick');
  // The kinds the plan places are the ones the selectors are made for.
  for (const plan of BLOCK_PLANS) {
    assertEquals(toolSelectors(plan.kind).slot.includes(plan.kind), true);
  }
});
