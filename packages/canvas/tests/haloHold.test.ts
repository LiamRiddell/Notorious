/**
 * @module
 * The chat highlight's hold (haloHighlight.ts, chatSeams.ts, spatialIndex.ts, issue 3091): through
 * the constant-alpha hold the highlight asks for no frame of its own, only one at the hold's end,
 * and its boxes are read again only when the box of a highlighted id changes. Ten thousand ids with
 * writers changing other blocks cost nothing; a highlighted block that moves, vanishes or comes
 * back is drawn where it is.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { Rect } from "../src/camera.ts";
import { type SceneMotion, sceneMotion } from "../src/canvasMotion.ts";
import { ChatSeams } from "../src/chatSeams.ts";
import { HALO_HOLD_MS, HaloHighlight, type HaloMotion } from "../src/haloHighlight.ts";
import { SpatialIndex } from "../src/spatialIndex.ts";

const MOTION: HaloMotion = { fadeInMs: 100, fadeOutMs: 200, ease: (progress) => progress };
const STILL: HaloMotion = { fadeInMs: 0, fadeOutMs: 0, ease: (progress) => progress };

/**
 * A board of `count` blocks in a row, by id.
 */
function board(count: number): Map<string, Rect> {
  const boxes = new Map<string, Rect>();
  for (let at = 0; at < count; at++) boxes.set(`b${at}`, { x: at * 10, y: 0, w: 8, h: 8 });
  return boxes;
}

const ids = (count: number) => Array.from({ length: count }, (_, at) => `b${at}`);

/**
 * A highlight over `boxes` that counts how many boxes the index was asked for.
 */
function counted(boxes: Map<string, Rect>) {
  const state = { reads: 0 };
  const boxOf = (id: string) => {
    state.reads++;
    return boxes.get(id);
  };
  return { state, boxOf };
}

Deno.test("halo touched: only an id the highlight holds makes the boxes stale, once", () => {
  const halo = new HaloHighlight();
  const { boxOf } = counted(board(5));
  assertFalse(halo.touched("b1"), "nothing is on");
  halo.highlight(["b1", "b2"], "assistant", 0);
  assertFalse(halo.touched("b1"), "a new highlight is stale already");
  halo.plan(boxOf, 10, MOTION);
  assertFalse(halo.touched("b4"), "an id the highlight does not hold");
  assertFalse(halo.touched("__proto__"));
  assertFalse(halo.touched(""));
  assert(halo.touched("b2"));
  assertFalse(halo.touched("b1"), "stale already, nothing more to ask");
  halo.plan(boxOf, 20, MOTION);
  assert(halo.touched(null), "every block changed");
});

Deno.test("halo touched: a cleared or faded highlight hears nothing", () => {
  const halo = new HaloHighlight();
  const { boxOf } = counted(board(2));
  halo.highlight(["b0"], "assistant", 0);
  halo.plan(boxOf, 10, MOTION);
  halo.clear();
  assertFalse(halo.touched("b0"));
  halo.highlight(["b0"], "assistant", 0);
  assertEquals(halo.plan(boxOf, 100 + HALO_HOLD_MS + 200, MOTION), null);
  assertFalse(halo.touched("b0"));
});

Deno.test("halo hold: the time left is known only while the alpha is constant", () => {
  const halo = new HaloHighlight();
  assertEquals(halo.holdLeft(0, MOTION), null, "nothing on");
  halo.highlight(["b0"], "assistant", 1000);
  assertEquals(halo.holdLeft(1000, MOTION), null, "fading in");
  assertEquals(halo.holdLeft(1099, MOTION), null);
  assertEquals(halo.holdLeft(1100, MOTION), HALO_HOLD_MS);
  assertEquals(halo.holdLeft(1100 + 500, MOTION), HALO_HOLD_MS - 500);
  assertEquals(halo.holdLeft(1100 + HALO_HOLD_MS - 1, MOTION), 1);
  assertEquals(halo.holdLeft(1100 + HALO_HOLD_MS, MOTION), null, "fading out");
  assertEquals(halo.holdLeft(1100 + HALO_HOLD_MS + 200, MOTION), null, "gone");
  assertEquals(halo.holdLeft(-50, MOTION), null, "before it began");
});

Deno.test("halo hold: reduced motion holds from the first frame and ends at once", () => {
  const halo = new HaloHighlight();
  halo.highlight(["b0"], "assistant", 0);
  assertEquals(halo.holdLeft(0, STILL), HALO_HOLD_MS);
  assertEquals(halo.holdLeft(HALO_HOLD_MS - 1, STILL), 1);
  assertEquals(halo.holdLeft(HALO_HOLD_MS, STILL), null);
});

Deno.test("halo: 1,000 changes to other blocks cost 10,000 ids zero rebuilds", () => {
  const boxes = board(20_000);
  const { state, boxOf } = counted(boxes);
  const halo = new HaloHighlight();
  halo.highlight(ids(10_000), "assistant", 0);
  halo.plan(boxOf, 10, MOTION);
  assertEquals(state.reads, 10_000);
  for (let at = 0; at < 1000; at++) {
    // Fifteen writers moving blocks the highlight does not hold.
    assertFalse(halo.touched(`b${10_000 + (at % 10_000)}`));
    assertFalse(halo.touched(`other${at}`));
    halo.plan(boxOf, 100 + at, MOTION);
  }
  assertEquals(state.reads, 10_000);
});

Deno.test("halo: a highlighted ring moves with its block during the hold", () => {
  const boxes = board(4);
  const { state, boxOf } = counted(boxes);
  const halo = new HaloHighlight();
  halo.highlight(["b1", "b2"], "assistant", 0);
  assertEquals(halo.plan(boxOf, 500, MOTION)?.rects[0], { x: 10, y: 0, w: 8, h: 8 });
  boxes.set("b1", { x: 500, y: 40, w: 8, h: 8 });
  assert(halo.touched("b1"));
  const moved = halo.plan(boxOf, 600, MOTION);
  assertEquals(moved?.rects, [{ x: 500, y: 40, w: 8, h: 8 }, { x: 20, y: 0, w: 8, h: 8 }]);
  assertEquals(state.reads, 4);
});

Deno.test("halo: the one outline of many follows a highlighted block that moves", () => {
  const boxes = board(300);
  const halo = new HaloHighlight();
  const { boxOf } = counted(boxes);
  halo.highlight(ids(250), "assistant", 0);
  assertEquals(halo.plan(boxOf, 500, MOTION)?.rects, [{ x: 0, y: 0, w: 2498, h: 8 }]);
  // The last block moves out to the right and down: the bounds grow with it.
  boxes.set("b249", { x: 5000, y: 90, w: 10, h: 10 });
  assert(halo.touched("b249"));
  assertEquals(halo.plan(boxOf, 600, MOTION)?.rects, [{ x: 0, y: 0, w: 5010, h: 100 }]);
  // The first block moves away: the bounds shrink from the left.
  boxes.set("b0", { x: 1000, y: 0, w: 8, h: 8 });
  assert(halo.touched("b0"));
  assertEquals(halo.plan(boxOf, 700, MOTION)?.rects, [{ x: 10, y: 0, w: 5000, h: 100 }]);
});

Deno.test("halo: blocks that vanish mid hold leave the highlight, and the outline shrinks to rings", () => {
  const boxes = board(300);
  const halo = new HaloHighlight();
  const { boxOf } = counted(boxes);
  halo.highlight(ids(201), "assistant", 0);
  assertEquals(halo.plan(boxOf, 500, MOTION)?.outline, true);
  boxes.delete("b200");
  assert(halo.touched("b200"));
  const rings = halo.plan(boxOf, 600, MOTION);
  assertEquals(rings?.outline, false);
  assertEquals(rings?.rects.length, 200);
  for (let at = 0; at < 200; at++) {
    boxes.delete(`b${at}`);
    halo.touched(`b${at}`);
  }
  assertEquals(halo.plan(boxOf, 700, MOTION), null, "every id gone ends the highlight");
  assertFalse(halo.active);
});

Deno.test("halo: an id that comes back mid hold is drawn again", () => {
  const boxes = board(3);
  const { boxOf } = counted(boxes);
  const halo = new HaloHighlight();
  halo.highlight(["b0", "late"], "assistant", 0);
  assertEquals(halo.plan(boxOf, 500, MOTION)?.rects.length, 1);
  boxes.set("late", { x: 90, y: 90, w: 5, h: 5 });
  assert(halo.touched("late"));
  assertEquals(halo.plan(boxOf, 600, MOTION)?.rects.length, 2);
});

Deno.test("halo: duplicate ids are one id, so one change makes one rebuild", () => {
  const boxes = board(3);
  const { state, boxOf } = counted(boxes);
  const halo = new HaloHighlight();
  halo.highlight(["b1", "b1", "b1", "b2", "b2"], "assistant", 0);
  assertEquals(halo.plan(boxOf, 500, MOTION)?.rects.length, 2);
  assertEquals(state.reads, 2);
  assert(halo.touched("b1"));
  assertFalse(halo.touched("b1"));
  halo.plan(boxOf, 600, MOTION);
  assertEquals(state.reads, 4);
});

Deno.test("halo: a new highlight reads its boxes at once, whatever was said before", () => {
  const boxes = board(3);
  const { state, boxOf } = counted(boxes);
  const halo = new HaloHighlight();
  halo.highlight(["b0"], "assistant", 0);
  halo.plan(boxOf, 10, MOTION);
  halo.highlight(["b2"], "assistant", 0);
  assertEquals(halo.plan(boxOf, 20, MOTION)?.rects[0]?.x, 20);
  assertEquals(state.reads, 2);
});

/**
 * Seams over a board, on a clock the test moves, with the frames asked for and the waits armed
 * counted, and waits that run when the test moves the clock past them.
 */
function held(count: number, motion: SceneMotion = sceneMotion()) {
  const boxes = board(count);
  const waits: { at: number; run: () => void; live: boolean }[] = [];
  const state = {
    now: 0,
    redraws: 0,
    reads: 0,
    armed: 0,
    canceled: 0,
    waits: waits,
  };
  const chat = new ChatSeams({
    rect: (id) => {
      state.reads++;
      return boxes.get(id);
    },
    motion: () => motion,
    redraw: () => void (state.redraws += 1),
    now: () => state.now,
    after: (delayMs, run) => {
      state.armed++;
      const wait = { at: state.now + delayMs, run, live: true };
      state.waits.push(wait);
      return () => {
        if (!wait.live) return;
        wait.live = false;
        state.canceled++;
      };
    },
    gliding: () => false,
  });
  /**
   * Moves the clock to `now` and runs the waits that came due.
   */
  const advance = (now: number) => {
    state.now = now;
    for (const wait of state.waits) {
      if (wait.live && wait.at <= now) {
        wait.live = false;
        wait.run();
      }
    }
  };
  return { chat, state, boxes, advance, motion };
}

Deno.test("chat seams: the hold of 10,000 ids with writers on asks for no frame of its own", () => {
  const { chat, state, boxes, advance, motion } = held(20_000);
  assert(chat.highlight(ids(10_000), "assistant"));
  assertEquals(state.redraws, 1);
  // The fade in asks for each frame it is drawn in.
  advance(motion.fastMs / 2);
  assertEquals(chat.frame().halo?.alpha !== 1, true);
  assertEquals(state.redraws, 2);
  // Into the hold. The frame that arrives there is the last that asks for nothing more.
  advance(motion.fastMs + 1);
  const entered = state.redraws;
  assertEquals(chat.frame().halo?.alpha, 1);
  assertEquals(state.redraws, entered, "the hold asks for no frame");
  assertEquals(state.armed, 1, "one wait for the end of the hold");
  const reads = state.reads;
  // Fifteen writers change other blocks for a thousand frames, and the camera pans through them.
  for (let at = 0; at < 1000; at++) {
    boxes.set(`b${10_000 + (at % 10_000)}`, { x: at, y: at, w: 4, h: 4 });
    chat.blockChanged(`b${10_000 + (at % 10_000)}`);
    chat.blockChanged(`other${at}`);
    advance(motion.fastMs + 1 + at);
    assertEquals(chat.frame().halo?.alpha, 1);
  }
  assertEquals(state.redraws, entered, "no frame of its own through the hold");
  assertEquals(state.armed, 1, "and no second wait");
  assertEquals(state.reads, reads, "no box read again");
  assertEquals(chat.framesAsked, state.redraws, "every frame asked for is counted");
});

Deno.test("chat seams: one frame at the end of the hold, then each frame of the fade out", () => {
  const { chat, state, advance, motion } = held(3);
  chat.highlight(["a0", "b0", "b1"], "assistant");
  advance(motion.fastMs + 1);
  chat.frame();
  const wait = state.waits[0];
  assert(wait !== undefined && wait.live);
  const holdEnd = motion.fastMs + HALO_HOLD_MS;
  assert(wait.at >= holdEnd && wait.at <= holdEnd + 2, "it wakes at the end of the hold");
  const before = state.redraws;
  advance(wait.at);
  assertEquals(state.redraws, before + 1, "the wake asks for one frame");
  const fading = chat.frame().halo;
  assert(fading !== undefined && fading.alpha < 1);
  assertEquals(state.redraws, before + 2, "the fade out asks for each frame");
  advance(wait.at + motion.slowMs + 5);
  assertEquals(chat.frame(), {});
  assertEquals(state.redraws, before + 2, "a faded highlight asks for nothing");
  assertEquals(state.armed, 1);
});

Deno.test("chat seams: a wake that comes early waits again for what is left", () => {
  const { chat, state, advance, motion } = held(3);
  chat.highlight(["b0"], "assistant");
  advance(motion.fastMs + 1);
  chat.frame();
  const wait = state.waits[0];
  assert(wait !== undefined);
  // The timer fires a few milliseconds before the hold ends.
  const early = motion.fastMs + HALO_HOLD_MS - 3;
  state.now = early;
  wait.live = false;
  wait.run();
  assertEquals(chat.frame().halo?.alpha, 1);
  assertEquals(state.armed, 2, "it waits again");
  const again = state.waits[1];
  assert(again !== undefined && again.at >= motion.fastMs + HALO_HOLD_MS);
});

Deno.test("chat seams: a highlighted block that moves in the hold asks for one frame and is redrawn", () => {
  const { chat, state, boxes, advance, motion } = held(10);
  chat.highlight(["b1", "b2"], "assistant");
  advance(motion.fastMs + 1);
  chat.frame();
  const before = state.redraws;
  boxes.set("b1", { x: 300, y: 300, w: 8, h: 8 });
  chat.blockChanged("b1");
  assertEquals(state.redraws, before + 1);
  chat.blockChanged("b1");
  assertEquals(state.redraws, before + 1, "the frame asked for is shared by every change");
  assertEquals(chat.frame().halo?.rects[0], { x: 300, y: 300, w: 8, h: 8 });
  assertEquals(state.redraws, before + 1, "and the frame asks for nothing more");
});

Deno.test("chat seams: a change to any other block asks for nothing", () => {
  const { chat, state, advance, motion } = held(10);
  chat.blockChanged("b1");
  assertEquals(state.redraws, 0, "no highlight on");
  chat.highlight(["b1"], "assistant");
  advance(motion.fastMs + 1);
  chat.frame();
  const before = state.redraws;
  for (const other of ["b2", "__proto__", "", "constructor", "B1", "b1​"]) {
    chat.blockChanged(other);
  }
  assertEquals(state.redraws, before);
});

Deno.test("chat seams: a board loaded again redraws a highlight on", () => {
  const { chat, state, advance, motion } = held(10);
  chat.highlight(["b1"], "assistant");
  advance(motion.fastMs + 1);
  chat.frame();
  const before = state.redraws;
  chat.blockChanged(null);
  assertEquals(state.redraws, before + 1);
});

Deno.test("chat seams: a new highlight, an empty one and dispose cancel the wait", () => {
  const { chat, state, advance, motion } = held(10);
  chat.highlight(["b1"], "assistant");
  advance(motion.fastMs + 1);
  chat.frame();
  assertEquals(state.armed, 1);
  chat.highlight(["b2"], "assistant");
  assertEquals(state.canceled, 1, "a new highlight starts its own timeline");
  advance(2 * motion.fastMs + 2);
  chat.frame();
  assertEquals(state.armed, 2);
  chat.highlight([], "assistant");
  assertEquals(state.canceled, 2);
  assertEquals(chat.frame(), {});
  chat.highlight(["b2"], "assistant");
  advance(state.now + motion.fastMs + 1);
  chat.frame();
  chat.dispose();
  assertEquals(state.canceled, 3);
  chat.dispose();
  assertEquals(state.canceled, 3, "let go of once");
});

Deno.test("chat seams: a refused highlight leaves the wait and the timeline alone", () => {
  const { chat, state, advance, motion } = held(10);
  chat.highlight(["b1"], "assistant");
  advance(motion.fastMs + 1);
  chat.frame();
  assertFalse(chat.highlight("b1", "assistant"));
  assertFalse(chat.highlight(["b1"], "__proto__"));
  assertEquals(state.canceled, 0);
  assertEquals(chat.frame().halo?.alpha, 1);
});

Deno.test("chat seams: ids that vanish in the hold end it with one frame and no wait left", () => {
  const { chat, state, boxes, advance, motion } = held(3);
  chat.highlight(["b0", "b1"], "assistant");
  advance(motion.fastMs + 1);
  chat.frame();
  boxes.clear();
  chat.blockChanged("b0");
  chat.blockChanged("b1");
  assertEquals(chat.frame(), {});
  assertEquals(state.canceled, 1, "the wait for an end that has come is canceled");
  const asked = state.redraws;
  assertEquals(chat.frame(), {});
  assertEquals(state.redraws, asked);
});

Deno.test("chat seams: reduced motion holds from the first frame with one wait and no fade", () => {
  const reduced: SceneMotion = { ...sceneMotion(), reduced: true, fastMs: 0, slowMs: 0 };
  const { chat, state, advance } = held(10, reduced);
  chat.highlight(["b1"], "assistant");
  const asked = state.redraws;
  assertEquals(chat.frame().halo?.alpha, 1);
  assertEquals(state.redraws, asked, "the hold asks for nothing");
  assertEquals(state.armed, 1);
  const wait = state.waits[0];
  assert(wait !== undefined);
  advance(wait.at);
  assertEquals(state.redraws, asked + 1);
  assertEquals(chat.frame(), {}, "it goes at once");
  assertEquals(state.redraws, asked + 1);
});

Deno.test("spatial index: the listener hears a box that was added, moved, resized or removed", () => {
  const heard: (string | null)[] = [];
  const index = new SpatialIndex((id) => void heard.push(id));
  index.set("a", { x: 0, y: 0, w: 10, h: 10 });
  index.set("a", { x: 5, y: 0, w: 10, h: 10 });
  index.set("a", { x: 5, y: 0, w: 20, h: 10 });
  index.set("a", { x: 5, y: 0, w: 20, h: 40 });
  index.set("a", { x: 5, y: 9, w: 20, h: 40 });
  index.delete("a");
  assertEquals(heard, ["a", "a", "a", "a", "a", "a"]);
});

Deno.test("spatial index: the listener hears nothing for a box that stayed, or a block never indexed", () => {
  const heard: (string | null)[] = [];
  const index = new SpatialIndex((id) => void heard.push(id));
  index.set("a", { x: 0, y: 0, w: 10, h: 10 }, 1);
  heard.length = 0;
  // A layer change or a new rectangle object with the same box is not a change of box.
  index.set("a", { x: 0, y: 0, w: 10, h: 10 }, 2);
  index.set("a", { x: 0, y: 0, w: 10, h: 10 }, 1, { z: "m", parent: null, level: 0 });
  index.delete("never");
  assertEquals(heard, []);
});

Deno.test("spatial index: clearing tells everything changed, and no listener is fine", () => {
  const heard: (string | null)[] = [];
  const index = new SpatialIndex((id) => void heard.push(id));
  index.set("a", { x: 0, y: 0, w: 1, h: 1 });
  index.clear();
  assertEquals(heard, ["a", null]);
  const quiet = new SpatialIndex();
  quiet.set("a", { x: 0, y: 0, w: 1, h: 1 });
  quiet.delete("a");
  quiet.clear();
  assertEquals(quiet.size, 0);
});
