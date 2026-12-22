/**
 * @module
 * Tests for the preview difference the overlay draws (#3560): the ids read safely from anything the
 * scene is handed, the strongest kind winning an id named twice, ids the board does not have or
 * lost while the run went, the boxes cached so a frame in which nothing moved allocates nothing,
 * the seams that ask for a frame, and the drawing held to one size on screen at every zoom.
 */
import { assert, assertEquals, assertFalse, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Rect } from "../src/camera.ts";
import { sceneMotion } from "../src/canvasMotion.ts";
import { ChatSeams } from "../src/chatSeams.ts";
import {
  differenceIsEmpty,
  type DifferencePlan,
  drawDifference,
} from "../src/overlayDifference.ts";
import { cssColor } from "../src/overlay/overlayShapes.ts";
import {
  differenceIdsOf,
  MAX_DIFFERENCE_BLOCKS,
  MAX_DIFFERENCE_IDS_READ,
  PreviewDifference,
} from "../src/previewDifference.ts";

const BOXES = new Map<string, Rect>([
  ["a", { x: 0, y: 0, w: 10, h: 10 }],
  ["b", { x: 20, y: 0, w: 10, h: 10 }],
  ["c", { x: 40, y: 0, w: 10, h: 10 }],
]);
const boxOf = (id: string) => BOXES.get(id);
const RECT_A: Rect = { x: 0, y: 0, w: 10, h: 10 };
const RECT_NEW: Rect = { x: 90, y: 0, w: 10, h: 10 };

Deno.test("difference ids: each kind keeps its distinct ids in order", () => {
  assertEquals(differenceIdsOf({ added: ["a", "a", "b"], changed: ["c"], removed: [] }), {
    added: ["a", "b"],
    changed: ["c"],
    removed: [],
  });
  assertEquals(differenceIdsOf({}), { added: [], changed: [], removed: [] });
});

Deno.test("difference ids: an id named under two kinds is drawn once, as the strongest", () => {
  const read = differenceIdsOf({ added: ["a", "b", "c"], changed: ["b", "c"], removed: ["c"] });
  assertEquals(read, { added: ["a"], changed: ["b"], removed: ["c"] });
});

Deno.test("difference ids: at most MAX_DIFFERENCE_BLOCKS of each kind are kept", () => {
  const many = Array.from({ length: 1000 }, (_, position) => `id-${position}`);
  const read = differenceIdsOf({ added: many, changed: [], removed: [] });
  assertEquals(read.added.length, MAX_DIFFERENCE_BLOCKS);
  assertEquals(read.added[0], "id-0");
});

Deno.test("difference ids: a list past the read limit refuses the whole difference (hostile)", () => {
  const huge = Array.from({ length: MAX_DIFFERENCE_IDS_READ + 1 }, (_, position) => `${position}`);
  const empty = { added: [], changed: [], removed: [] };
  assertEquals(differenceIdsOf({ added: huge, changed: ["a"], removed: ["b"] }), empty);
});

Deno.test("difference ids: anything that is not three lists of ids clears the difference (hostile)", () => {
  const empty = { added: [], changed: [], removed: [] };
  const hostile: unknown[] = [
    null,
    undefined,
    "a",
    42,
    ["a"],
    { added: "a" },
    { added: [1] },
    { added: [""] },
    { added: ["x".repeat(513)] },
    { added: ["a"], extra: ["b"] },
    { added: new Array<string>(3) },
    {
      get added() {
        throw new RangeError("read");
      },
    },
  ];
  for (const sets of hostile) assertEquals(differenceIdsOf(sets), empty);
});

Deno.test("difference ids: prototype names are ids like any other and change nothing (hostile)", () => {
  expectPrototypeUntouched(() => {
    const read = differenceIdsOf({ added: [...PROTOTYPE_WORDS], changed: [], removed: [] });
    assertEquals(read.added.length, PROTOTYPE_WORDS.length);
    const difference = new PreviewDifference();
    difference.set({ added: [...PROTOTYPE_WORDS], changed: [], removed: [] });
    assertEquals(difference.frame(boxOf), {});
  });
});

Deno.test("preview difference: set reports a change once, so a repeat draws nothing more", () => {
  const difference = new PreviewDifference();
  assert(difference.set({ added: ["a"], changed: [], removed: ["b"] }));
  assertFalse(difference.set({ added: ["a"], changed: [], removed: ["b"] }));
  assert(difference.set({ added: ["a"], changed: ["b"], removed: [] }));
  assert(difference.set(null));
  assertFalse(difference.set({}));
  assertEquals(difference.frame(boxOf), {});
});

Deno.test("preview difference: unknown ids draw nothing and a block that arrives is drawn", () => {
  const boxes = new Map(BOXES);
  const difference = new PreviewDifference();
  difference.set({ added: ["new"], changed: ["a"], removed: ["gone"] });
  assertEquals(difference.frame((id) => boxes.get(id)).difference?.added, []);
  assertEquals(difference.frame((id) => boxes.get(id)).difference?.changed, [RECT_A]);
  assert(difference.touched("new"));
  assertFalse(difference.touched("other"));
  boxes.set("new", RECT_NEW);
  assertEquals(difference.frame((id) => boxes.get(id)).difference?.added, [RECT_NEW]);
});

Deno.test("preview difference: a block removed from the board mid-run drops out, the rest stay", () => {
  const boxes = new Map(BOXES);
  const difference = new PreviewDifference();
  difference.set({ added: [], changed: ["a", "b"], removed: ["c"] });
  assertEquals(difference.frame((id) => boxes.get(id)).difference?.changed.length, 2);
  boxes.delete("b");
  boxes.delete("c");
  const plan = difference.frame((id) => boxes.get(id)).difference;
  assertEquals(plan?.changed, [RECT_A]);
  assertEquals(plan?.removed, []);
  boxes.delete("a");
  assertEquals(difference.frame((id) => boxes.get(id)), {});
});

Deno.test("preview difference: a frame in which nothing moved returns the same plan", () => {
  const difference = new PreviewDifference();
  difference.set({ added: ["a"], changed: ["b"], removed: ["c"] });
  const first = difference.frame(boxOf).difference;
  assertStrictEquals(difference.frame(boxOf).difference, first);
  const moved = new Map(BOXES);
  moved.set("a", { x: 5, y: 5, w: 10, h: 10 });
  assert(difference.frame((id) => moved.get(id)).difference !== first);
});

function seams() {
  const boxes = new Map(BOXES);
  const state = { redraws: 0 };
  const chat = new ChatSeams({
    rect: (id) => boxes.get(id),
    motion: () => sceneMotion(),
    redraw: () => void (state.redraws += 1),
    gliding: () => false,
  });
  return { chat, state, boxes };
}

Deno.test("chat seams: a difference asks for one frame, a repeat for none, a held block's change for one", () => {
  const { chat, state } = seams();
  assert(chat.showDifference({ added: ["a"], changed: [], removed: [] }));
  assertEquals(state.redraws, 1);
  assertFalse(chat.showDifference({ added: ["a"], changed: [], removed: [] }));
  assertEquals(state.redraws, 1);
  chat.blockChanged("a");
  chat.blockChanged("zzz");
  assertEquals(state.redraws, 2);
  assertEquals(chat.frame().difference?.added, [RECT_A]);
  chat.showDifference(null);
  assertEquals(chat.frame(), {});
  assertEquals(state.redraws, 3);
});

/**
 * A context that records the line width and dash of each stroke.
 */
const BUTT: CanvasLineCap = "butt";

function recording() {
  const strokes: { width: number; dash: readonly number[]; style: string }[] = [];
  let dash: readonly number[] = [];
  const context = {
    lineWidth: 1,
    lineCap: BUTT,
    strokeStyle: "",
    fillStyle: "",
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    fill: () => {},
    fillRect: () => {},
    stroke: () => {},
    setLineDash: (next: Iterable<number>) => void (dash = [...next]),
    strokeRect() {
      strokes.push({ width: context.lineWidth, dash, style: String(context.strokeStyle) });
    },
  };
  return { context, strokes };
}

const MARKS = { success: 0x00ff00, warning: 0xffaa00, danger: 0xff0000 };
const PLAN: DifferencePlan = {
  added: [{ x: 0, y: 0, w: 100, h: 100 }],
  changed: [{ x: 200, y: 0, w: 100, h: 100 }],
  removed: [{ x: 400, y: 0, w: 100, h: 100 }],
};

Deno.test("draw difference: the line holds its width and the kinds differ by dash at every zoom", () => {
  for (const zoom of [0.02, 0.5, 1, 8, 64]) {
    const { context, strokes } = recording();
    drawDifference(context, PLAN, { x: 0, y: 0, zoom }, MARKS, cssColor);
    assertEquals(strokes.length, 3, `zoom ${zoom}`);
    for (const stroke of strokes) assertEquals(stroke.width, 2, `zoom ${zoom}`);
    assertEquals(new Set(strokes.map((stroke) => stroke.dash.join(","))).size, 3);
    assertEquals(new Set(strokes.map((stroke) => stroke.style)).size, 3);
  }
});

Deno.test("draw difference: no plan, an empty plan and boxes that are not numbers draw nothing (hostile)", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const none = recording();
  drawDifference(none.context, undefined, camera, MARKS, cssColor);
  drawDifference(none.context, { added: [], changed: [], removed: [] }, camera, MARKS, cssColor);
  drawDifference(
    none.context,
    {
      added: [{ x: Number.NaN, y: 0, w: 5, h: 5 }],
      changed: [{ x: 0, y: 0, w: -1, h: 5 }],
      removed: [],
    },
    camera,
    MARKS,
    cssColor,
  );
  assertEquals(none.strokes.length, 0);
  assert(differenceIsEmpty(undefined));
  assertFalse(differenceIsEmpty(PLAN));
});
