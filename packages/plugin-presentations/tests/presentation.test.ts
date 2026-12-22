/**
 * @module
 * The pure parts of presenting frames as slides (#235): which frames are slides, the camera and
 * the hole of a slide, the slide that stays when frames change, the steps and the progress, and
 * what a key does. Hostile inputs (sizes that are no number, prototype words as keys, huge or
 * empty lists) give a slide or an honest nothing, never a crash.
 */
import "#plugin-words";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { FrameRow, KeyPress, Rect } from "@notorious/app/plugin";
import {
  presentClickOf,
  presentKey,
  progressOf,
  settleSlide,
  SLIDE_MARGIN,
  slideCamera,
  slideIds,
  steppedSlide,
} from "../src/presentation.ts";

/**
 * A key press with no modifier held, or those given.
 */
const keyPress = (key: string, modifiers: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...modifiers,
});

const row = (id: string, hidden = false): FrameRow => ({
  id,
  name: id,
  depth: 0,
  level: null,
  hidden,
});

const sized = (_id: string): Rect => ({ x: 0, y: 0, w: 100, h: 50 });

Deno.test("presentation: slides are the listed frames in their order, hidden ones skipped", () => {
  const rows = [row("a"), row("b", true), row("c")];
  assertEquals(slideIds(rows, sized), ["a", "c"]);
  assertEquals(slideIds([], sized), []);
});

Deno.test("presentation: a frame the scene lacks or that has no size is no slide", () => {
  const rect = (id: string): Rect | undefined => {
    if (id === "gone") return undefined;
    if (id === "flat") return { x: 0, y: 0, w: 0, h: 10 };
    if (id === "nan") return { x: 0, y: 0, w: Number.NaN, h: 10 };
    if (id === "far") return { x: Number.POSITIVE_INFINITY, y: 0, w: 10, h: 10 };
    return sized(id);
  };
  const rows = ["gone", "flat", "nan", "far", "ok"].map((id) => row(id));
  assertEquals(slideIds(rows, rect), ["ok"]);
});

Deno.test("presentation: prototype words as frame ids are ordinary ids", () => {
  const rows = PROTOTYPE_WORDS.map((word) => row(word));
  assertEquals(slideIds(rows, sized), [...PROTOTYPE_WORDS]);
});

Deno.test("presentation: the camera fits the frame with a margin and puts it in the middle", () => {
  const { camera, hole } = slideCamera({ x: 100, y: 200, w: 400, h: 200 }, 1000, 600);
  // Width allows 952 / 400 = 2.38; height allows 552 / 200 = 2.76: the width decides.
  assertAlmostEquals(camera.zoom, (1000 - SLIDE_MARGIN * 2) / 400, 1e-9);
  assertAlmostEquals(hole.w, 400 * camera.zoom, 1e-6);
  assertAlmostEquals(hole.h, 200 * camera.zoom, 1e-6);
  assertAlmostEquals(hole.x + hole.w / 2, 500, 1e-6);
  assertAlmostEquals(hole.y + hole.h / 2, 300, 1e-6);
});

Deno.test("presentation: a tall frame is fitted by its height", () => {
  const { camera, hole } = slideCamera({ x: 0, y: 0, w: 100, h: 1000 }, 800, 600);
  assertAlmostEquals(camera.zoom, (600 - SLIDE_MARGIN * 2) / 1000, 1e-9);
  assert(hole.x > SLIDE_MARGIN);
});

Deno.test("presentation: a tiny frame is shown as large as the board zooms, a huge one as small", () => {
  assertEquals(slideCamera({ x: 0, y: 0, w: 1, h: 1 }, 800, 600).camera.zoom, 4);
  assertEquals(slideCamera({ x: 0, y: 0, w: 1e9, h: 1e9 }, 800, 600).camera.zoom, 0.01);
});

Deno.test("presentation: a screen smaller than the margins still gives a finite camera", () => {
  const screens: readonly (readonly [number, number])[] = [[0, 0], [10, 10], [-5, 100], [
    Number.NaN,
    50,
  ]];
  for (const [width, height] of screens) {
    const { camera, hole } = slideCamera({ x: 5, y: 5, w: 100, h: 100 }, width, height);
    assert(Number.isFinite(camera.x) && Number.isFinite(camera.y) && Number.isFinite(camera.zoom));
    assert(hole.w >= 0 && hole.h >= 0);
  }
});

Deno.test("presentation: the hole never leaves the screen", () => {
  const { hole } = slideCamera({ x: -50, y: -50, w: 4000, h: 10 }, 400, 400);
  assert(hole.x >= 0 && hole.y >= 0 && hole.x + hole.w <= 400 && hole.y + hole.h <= 400);
});

Deno.test("presentation: a slide still there keeps its frame whatever its place", () => {
  assertEquals(settleSlide(["x", "a", "b"], "a", 0), { frame: "a", index: 1 });
});

Deno.test("presentation: a slide removed gives way to the one now at its place", () => {
  assertEquals(settleSlide(["a", "c", "d"], "b", 1), { frame: "c", index: 1 });
  // The last slide removed: the new last.
  assertEquals(settleSlide(["a", "b"], "c", 2), { frame: "b", index: 1 });
  assertEquals(settleSlide(["a"], "z", -4), { frame: "a", index: 0 });
  assertEquals(settleSlide(["a", "b"], "z", Number.NaN), { frame: "a", index: 0 });
});

Deno.test("presentation: with no slide left nothing is settled", () => {
  assertEquals(settleSlide([], "a", 0), null);
});

Deno.test("presentation: steps are held at the first and the last slide", () => {
  assertEquals(steppedSlide(0, -1, 5), 0);
  assertEquals(steppedSlide(4, 1, 5), 4);
  assertEquals(steppedSlide(2, 1, 5), 3);
  assertEquals(steppedSlide(2, 1_000_000, 5), 4);
  assertEquals(steppedSlide(2, 1, 0), 0);
});

Deno.test("presentation: progress runs from nothing to all, and one slide is all", () => {
  assertEquals(progressOf(0, 5), 0);
  assertEquals(progressOf(4, 5), 1);
  assertEquals(progressOf(2, 5), 0.5);
  assertEquals(progressOf(0, 1), 1);
  assertEquals(progressOf(0, 0), 1);
  assertEquals(progressOf(99, 5), 1);
  assertEquals(progressOf(-3, 5), 0);
});

Deno.test("presentation: arrows, Space, Page Down and Enter step on; their opposites step back", () => {
  for (const key of ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"]) {
    assertEquals(presentKey(keyPress(key)), "next", key);
  }
  for (const key of ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"]) {
    assertEquals(presentKey(keyPress(key)), "previous", key);
  }
  assertEquals(presentKey(keyPress(" ", { shiftKey: true })), "previous");
  assertEquals(presentKey(keyPress("Home")), "first");
  assertEquals(presentKey(keyPress("End")), "last");
  assertEquals(presentKey(keyPress("Escape")), "leave");
});

Deno.test("presentation: every other key is kept from the board, F and the tool letters included", () => {
  for (const key of ["f", "F", "v", "h", "Delete", "F2", "Tab", "a", "1", "/", "Shift"]) {
    assertEquals(presentKey(keyPress(key)), "nothing", key);
  }
});

Deno.test("presentation: prototype words and odd keys are no step", () => {
  for (const word of [...PROTOTYPE_WORDS, "", "ArrowRightArrowRight", "\u0000", "𝐀rrowRight"]) {
    assertEquals(presentKey(keyPress(word)), "nothing", word);
  }
});

Deno.test("presentation: a chord with Ctrl, Cmd or Alt is the window's", () => {
  assertEquals(presentKey(keyPress("ArrowRight", { ctrlKey: true })), null);
  assertEquals(presentKey(keyPress("z", { metaKey: true })), null);
  assertEquals(presentKey(keyPress("ArrowLeft", { altKey: true })), null);
});

const HOLE: Rect = { x: 100, y: 50, w: 600, h: 400 };

Deno.test("present click: a linked block inside the slide is followed, anything else steps on", () => {
  const linked = () => "button";
  assertEquals(presentClickOf({ x: 300, y: 200 }, HOLE, linked), {
    kind: "follow",
    block: "button",
  });
  assertEquals(presentClickOf({ x: 300, y: 200 }, HOLE, () => undefined), { kind: "next" });
  // On the cover, outside the slide, nothing is there to follow.
  for (
    const point of [{ x: 10, y: 200 }, { x: 300, y: 10 }, { x: 701, y: 200 }, { x: 300, y: 451 }]
  ) {
    assertEquals(presentClickOf(point, HOLE, linked), { kind: "next" }, JSON.stringify(point));
  }
  // The slide's edge is inside it.
  assertEquals(presentClickOf({ x: 100, y: 50 }, HOLE, linked).kind, "follow");
  assertEquals(presentClickOf({ x: 700, y: 450 }, HOLE, linked).kind, "follow");
});

Deno.test("hostile: a click at no point, or on a slide with no size, steps on and asks nothing", () => {
  let asked = 0;
  const linked = () => (asked++, "button");
  for (const x of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(presentClickOf({ x, y: 10 }, HOLE, linked), { kind: "next" });
    assertEquals(presentClickOf({ x: 10, y: x }, HOLE, linked), { kind: "next" });
  }
  assertEquals(asked, 0);
  const empty: Rect = { x: 0, y: 0, w: 0, h: 0 };
  assertEquals(presentClickOf({ x: 1, y: 1 }, empty, linked), { kind: "next" });
  assertEquals(presentClickOf({ x: 0, y: 0 }, empty, linked).kind, "follow");
});
