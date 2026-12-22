/**
 * @module
 * The labeled blocks a cull names (#1315): on a board of 5,000 frames, a cull zoomed in on one
 * frame reads that one, in the middle form from the blocks on screen and far out from the grid of
 * the labeled blocks; the whole board far out still names every frame. A frame renamed, hidden,
 * dragged, moved, turned into a kind that draws no name or removed mid-zoom is named or left out
 * as it is drawn, and hostile rectangles, areas and ids give honest answers.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { Rect } from "../src/camera.ts";
import { LabeledBlocks } from "../src/labeledBlocks.ts";

/**
 * A set that records every id it is asked whether it holds.
 */
class WatchedSet extends Set<string> {
  readonly asked: string[] = [];

  /**
   * Whether the set holds `id`, recorded.
   */
  override has(id: string): boolean {
    this.asked.push(id);
    return super.has(id);
  }
}

const FRAMES = 5_000;
const FRAME_SIZE = 400;
const GAP = 100;
const COLUMNS = 100;

/**
 * Where frame `at` of the board sits: a grid of COLUMNS frames a row, each FRAME_SIZE square.
 */
function frameRect(at: number): Rect {
  const step = FRAME_SIZE + GAP;
  return { x: (at % COLUMNS) * step, y: Math.floor(at / COLUMNS) * step, w: FRAME_SIZE, h: 300 };
}

/**
 * A board of FRAMES frames, labeled and placed, with where each is drawn.
 */
function frameBoard(): { labeled: LabeledBlocks; drawn: Map<string, Rect> } {
  const labeled = new LabeledBlocks();
  const drawn = new Map<string, Rect>();
  for (let at = 0; at < FRAMES; at++) {
    const id = `frame-${at}`;
    labeled.mark(id, true);
    labeled.place(id, frameRect(at));
    drawn.set(id, frameRect(at));
  }
  return { labeled, drawn };
}

/**
 * The area a cull covers around frame `at`, a little past its edges.
 */
function around(at: number): Rect {
  const rect = frameRect(at);
  return { x: rect.x - 20, y: rect.y - 20, w: rect.w + 40, h: rect.h + 40 };
}

/**
 * Where each id is drawn, read from `drawn`, counting the ids asked.
 */
function counted(drawn: ReadonlyMap<string, Rect>): {
  readonly asked: string[];
  readonly drawnOf: (id: string) => Rect | undefined;
} {
  const asked: string[] = [];
  return {
    asked,
    drawnOf: (id) => {
      asked.push(id);
      return drawn.get(id);
    },
  };
}

Deno.test("labeled blocks: 5,000 frames zoomed to one, in the middle form, read that one", () => {
  const { labeled } = frameBoard();
  const visible = new WatchedSet(["frame-2550", "note-1", "note-2"]);
  assertEquals(labeled.within(visible), ["frame-2550"]);
  // The blocks on screen were walked; nothing asked them about the 5,000 frames.
  assertEquals(visible.asked, []);
});

Deno.test("labeled blocks: a few frames among 10,000 blocks on screen are walked themselves", () => {
  const labeled = new LabeledBlocks();
  for (const id of ["frame-a", "frame-b", "frame-c"]) labeled.mark(id, true);
  const visible = new WatchedSet();
  for (let at = 0; at < 10_000; at++) visible.add(`note-${at}`);
  visible.add("frame-b");
  assertEquals(labeled.within(visible), ["frame-b"]);
  assertEquals(visible.asked, ["frame-a", "frame-b", "frame-c"]);
});

Deno.test("labeled blocks: 5,000 frames zoomed to one, far out, read the frames near it", () => {
  const { labeled, drawn } = frameBoard();
  const { asked, drawnOf } = counted(drawn);
  const named = labeled.drawnMeeting(around(2550), [], drawnOf);
  assertEquals([...named], ["frame-2550"]);
  // Only the frames in the grid cells the area covers were read, not all 5,000.
  assert(asked.length <= 9, `${asked.length} frames read`);
});

Deno.test("labeled blocks: the whole board far out names every frame", () => {
  const { labeled, drawn } = frameBoard();
  const board: Rect = { x: -1_000, y: -1_000, w: 60_000, h: 30_000 };
  const named = labeled.drawnMeeting(board, [], (id) => drawn.get(id));
  assertEquals(named.size, FRAMES);
  // Off to one side of the board, none.
  const away: Rect = { x: -90_000, y: -90_000, w: 1_000, h: 1_000 };
  assertEquals(labeled.drawnMeeting(away, [], (id) => drawn.get(id)).size, 0);
});

Deno.test("labeled blocks: a frame renamed or hidden mid-zoom is named as it is drawn", () => {
  const { labeled, drawn } = frameBoard();
  const area = around(10);
  // Renamed: the block arrives again, still labeled, in the same place.
  labeled.mark("frame-10", true);
  labeled.place("frame-10", frameRect(10));
  assertEquals([...labeled.drawnMeeting(area, [], (id) => drawn.get(id))], ["frame-10"]);
  assertEquals(labeled.within(new Set(["frame-10"])), ["frame-10"]);
  // Hidden by a frame, a layer or a fold: it is not drawn, so it is not named.
  const hidden = new Set(["frame-10"]);
  const shown = (id: string) => hidden.has(id) ? undefined : drawn.get(id);
  assertEquals(labeled.drawnMeeting(area, [], shown).size, 0);
  // Shown again on the next zoom step.
  hidden.clear();
  assertEquals([...labeled.drawnMeeting(area, [], shown)], ["frame-10"]);
});

Deno.test("labeled blocks: a frame dragged, moved or made unlabeled mid-zoom", () => {
  const { labeled, drawn } = frameBoard();
  const target = around(4999);
  // Dragged over frame 4999 by a gesture: placed where it was, drawn where the drag has it.
  const dragging = new Map(drawn);
  dragging.set("frame-0", frameRect(4999));
  const moving = [new Set(["frame-0", "not-labeled"])];
  const named = labeled.drawnMeeting(target, moving, (id) => dragging.get(id));
  assertEquals([...named].sort(), ["frame-0", "frame-4999"]);
  // Dropped there: the grid has its new place, and its old place names nothing.
  labeled.place("frame-0", frameRect(4999));
  drawn.set("frame-0", frameRect(4999));
  assertEquals([...labeled.drawnMeeting(target, [], (id) => drawn.get(id))].sort(), [
    "frame-0",
    "frame-4999",
  ]);
  assertEquals(labeled.drawnMeeting(around(0), [], (id) => drawn.get(id)).size, 0);
  // Turned into a kind that draws no name: it leaves the ids and the grid.
  labeled.mark("frame-0", false);
  assertEquals(labeled.has("frame-0"), false);
  assertEquals([...labeled.drawnMeeting(target, [], (id) => drawn.get(id))], ["frame-4999"]);
  // A block that draws no name is never placed.
  labeled.place("frame-0", frameRect(4999));
  assertEquals(labeled.within(new Set(["frame-0", "frame-4999"])), ["frame-4999"]);
  // Removed, then the board loaded whole.
  labeled.delete("frame-4999");
  assertEquals(labeled.drawnMeeting(target, [], (id) => drawn.get(id)).size, 0);
  labeled.clear();
  assertEquals([labeled.size, labeled.ids.size], [0, 0]);
  assertEquals(labeled.drawnMeeting({ x: 0, y: 0, w: 1e6, h: 1e6 }, [], () => undefined).size, 0);
});

Deno.test("labeled blocks: hostile rectangles and areas give honest answers", () => {
  const labeled = new LabeledBlocks();
  const drawn = new Map<string, Rect>();
  const edges = [...NUMERIC_EDGES, Number.NaN, Number.POSITIVE_INFINITY, -1, 2 ** 60];
  edges.forEach((value, at) => {
    const id = `edge-${at}`;
    const rect = { x: value, y: value, w: value, h: value };
    labeled.mark(id, true);
    labeled.place(id, rect);
    drawn.set(id, rect);
  });
  labeled.mark("plain", true);
  labeled.place("plain", { x: 0, y: 0, w: 100, h: 100 });
  drawn.set("plain", { x: 0, y: 0, w: 100, h: 100 });
  const near = labeled.drawnMeeting({ x: -10, y: -10, w: 20, h: 20 }, [], (id) => drawn.get(id));
  assert(near.has("plain"));
  // An area that is no number meets nothing, whatever the grid holds.
  for (const value of edges.filter((edge) => !Number.isFinite(edge))) {
    const area = { x: value, y: 0, w: 10, h: 10 };
    assertEquals(labeled.drawnMeeting(area, [], (id) => drawn.get(id)).size, 0, String(value));
  }
  // Placed again at an ordinary rectangle, each is found there.
  for (const id of labeled.ids) labeled.place(id, { x: 5_000, y: 5_000, w: 10, h: 10 });
  const met = labeled.drawnMeeting({ x: 4_990, y: 4_990, w: 30, h: 30 }, [], () => ({
    x: 5_000,
    y: 5_000,
    w: 10,
    h: 10,
  }));
  assertEquals(met.size, labeled.size);
});

Deno.test("labeled blocks: hostile ids are only ids", async () => {
  const hostile = [...PROTOTYPE_WORDS, ...TEXT_EDGES, "frameа", "<script>alert(1)</script>"];
  await expectPrototypeUntouched(() => {
    const labeled = new LabeledBlocks();
    for (const id of hostile) {
      labeled.mark(id, true);
      labeled.place(id, { x: 0, y: 0, w: 50, h: 50 });
    }
    const distinct = new Set(hostile);
    assertEquals(labeled.size, distinct.size);
    // The look-alike's plain twin draws no name.
    assertEquals(labeled.has("framea"), false);
    const all = labeled.drawnMeeting({ x: 0, y: 0, w: 10, h: 10 }, [hostile], () => ({
      x: 0,
      y: 0,
      w: 50,
      h: 50,
    }));
    assertEquals(all.size, distinct.size);
    assertEquals(labeled.within(new Set(PROTOTYPE_WORDS)).length, new Set(PROTOTYPE_WORDS).size);
    for (const id of hostile) labeled.delete(id);
    assertEquals(labeled.size, 0);
  });
});

Deno.test("labeled blocks: a kept block is shown though it is not on screen's list, only if it is labeled (ADR-0455)", () => {
  const labeled = new LabeledBlocks();
  labeled.mark("group", true);
  labeled.mark("frame", true);
  labeled.mark("note", false);
  const visible = new Set(["frame", "note"]);
  assertEquals(labeled.within(visible, ["group"]), ["frame", "group"]);
  assertEquals(labeled.within(visible, ["note", "missing", "frame"]), ["frame"]);
  assertEquals(labeled.within(visible, []), ["frame"]);
  assertEquals(labeled.within(new Set(), ["group"]), ["group"]);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(labeled.within(visible, [word]), ["frame"], word);
  }
});

Deno.test("labeled blocks: a kept block off screen is added only when it is one the index never holds (#2682)", () => {
  const labeled = new LabeledBlocks((id) => id.startsWith("group"));
  for (const id of ["group-a", "note-a", "note-b", "note-c"]) labeled.mark(id, true);
  const visible = new Set(["note-a"]);
  // Everything is selected, as Select All does: only the group is added, not the notes off screen.
  const found = labeled.within(visible, ["group-a", "note-a", "note-b", "note-c", "unlabeled"]);
  assertEquals(found.sort(), ["group-a", "note-a"]);
  // With no test given every kept labeled block counts, as before.
  const open = new LabeledBlocks();
  for (const id of ["group-a", "note-b"]) open.mark(id, true);
  assertEquals(open.within(new Set(), ["group-a", "note-b"]).sort(), ["group-a", "note-b"]);
  // Ten thousand selected notes add nothing.
  const many = new LabeledBlocks(() => false);
  const ids = Array.from({ length: 10_000 }, (_, at) => `n${at}`);
  for (const id of ids) many.mark(id, true);
  assertEquals(many.within(new Set(), ids), []);
});
