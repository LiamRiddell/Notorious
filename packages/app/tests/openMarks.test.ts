/**
 * The timing marks of a board's open (#160, ADR-0275): one User Timing mark a step, replaced by the
 * next open, never a growing list, and never a throw; and the first frame drawn after the first
 * blocks, marked with the board's id once the scene drew it (#1443).
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  clearOpenMarks,
  FIRST_FRAME_LOOKS,
  markFirstFrame,
  markOpen,
  OPEN_MARK_PREFIX,
  OPEN_STEPS,
  openMarkName,
} from "../src/openMarks.ts";

/**
 * The marks this module made, in the order made.
 */
function ours(): PerformanceEntry[] {
  return performance.getEntriesByType("mark").filter((entry) =>
    entry.name.startsWith(OPEN_MARK_PREFIX)
  );
}

Deno.test("marks are named under the prefix, one for each step", () => {
  const names = OPEN_STEPS.map(openMarkName);
  assertEquals(new Set(names).size, OPEN_STEPS.length);
  for (const name of names) assert(name.startsWith("notorious.board.open."));
});

Deno.test("a step marked twice keeps only the later mark", () => {
  clearOpenMarks();
  markOpen("begin");
  markOpen("begin");
  assertEquals(ours().length, 1);
  clearOpenMarks();
});

Deno.test("a detail is kept with the mark", () => {
  clearOpenMarks();
  markOpen("preview.none", "loaded first");
  const [entry] = ours();
  assert(entry !== undefined);
  assertEquals(Reflect.get(entry, "detail"), "loaded first");
  clearOpenMarks();
});

Deno.test("marks come in the order the steps were reached, with rising times", () => {
  clearOpenMarks();
  markOpen("begin");
  markOpen("scene");
  markOpen("first.blocks");
  const marks = ours();
  assertEquals(marks.map((mark) => mark.name), [
    openMarkName("begin"),
    openMarkName("scene"),
    openMarkName("first.blocks"),
  ]);
  const times = marks.map((mark) => mark.startTime);
  assertEquals(times, [...times].sort((left, right) => left - right));
  clearOpenMarks();
});

Deno.test("clearing removes the marks of every step and leaves other marks alone", () => {
  performance.mark("someone.else");
  for (const step of OPEN_STEPS) markOpen(step);
  assertEquals(ours().length, OPEN_STEPS.length);
  clearOpenMarks();
  assertEquals(ours().length, 0);
  assertEquals(performance.getEntriesByName("someone.else").length, 1);
  performance.clearMarks("someone.else");
});

Deno.test("a page without User Timing marks nothing and does not throw", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "performance");
  Object.defineProperty(globalThis, "performance", { value: undefined, configurable: true });
  try {
    markOpen("begin");
    markOpen("preview.none", "x".repeat(100_000));
    clearOpenMarks();
  } finally {
    if (original !== undefined) Object.defineProperty(globalThis, "performance", original);
  }
});

Deno.test("hostile details are kept as text and never evaluated", () => {
  clearOpenMarks();
  markOpen("preview.none", "<script>alert(1)</script>__proto__");
  const [entry] = ours();
  assertEquals(Reflect.get(entry ?? {}, "detail"), "<script>alert(1)</script>__proto__");
  clearOpenMarks();
});

/**
 * A scene's frames and a board left or not, with animation frames the test runs one at a time.
 */
function frameSource(board = "01JB8Q00000000000000000BRD") {
  const state = { frames: 0, gone: false };
  const waiting: (() => void)[] = [];
  const source = { board, frames: () => state.frames, gone: () => state.gone };
  const later = (callback: () => void) => void waiting.push(callback);
  // Runs the animation frame waiting now, as the page would at its next frame.
  const frame = () => waiting.splice(0).forEach((callback) => callback());
  return { state, source, later, frame, waiting };
}

/**
 * The first frame's mark, or undefined.
 */
function firstFrameMark(): PerformanceEntry | undefined {
  return performance.getEntriesByName(openMarkName("first.frame"), "mark")[0];
}

Deno.test("the first frame is marked once the scene has drawn, with the board's id", () => {
  clearOpenMarks();
  const { state, source, later, frame } = frameSource();
  markFirstFrame(source, later);
  frame();
  assertEquals(firstFrameMark(), undefined, "no frame drawn yet");
  state.frames += 1;
  frame();
  const mark = firstFrameMark();
  assert(mark !== undefined);
  assertEquals(Reflect.get(mark, "detail"), source.board);
  clearOpenMarks();
});

Deno.test("the first frame comes between first.blocks and loaded in the steps", () => {
  const steps: readonly string[] = OPEN_STEPS;
  assert(steps.indexOf("first.frame") === steps.indexOf("first.blocks") + 1);
  assert(steps.indexOf("first.frame") < steps.indexOf("loaded"));
});

Deno.test("a board left before its frame marks nothing and stops looking", () => {
  clearOpenMarks();
  const { state, source, later, frame, waiting } = frameSource();
  markFirstFrame(source, later);
  state.gone = true;
  state.frames += 1;
  frame();
  assertEquals(firstFrameMark(), undefined);
  assertEquals(waiting.length, 0, "no frame asked for after");
});

Deno.test("a scene that never draws is looked for a bounded number of frames", () => {
  clearOpenMarks();
  const { source, later, frame, waiting } = frameSource();
  markFirstFrame(source, later);
  let frames = 0;
  while (waiting.length > 0 && frames < FIRST_FRAME_LOOKS * 2) {
    frame();
    frames += 1;
  }
  assertEquals(frames, FIRST_FRAME_LOOKS);
  assertEquals(firstFrameMark(), undefined);
});

Deno.test("a page without animation frames marks no first frame and does not throw", () => {
  clearOpenMarks();
  const { source } = frameSource();
  const had = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
  Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  try {
    markFirstFrame(source);
  } finally {
    if (had !== undefined) Object.defineProperty(globalThis, "requestAnimationFrame", had);
  }
  assertEquals(firstFrameMark(), undefined);
});

Deno.test("hostile board ids are kept as the mark's text and never evaluated", () => {
  for (const board of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "x".repeat(100_000)]) {
    clearOpenMarks();
    const { state, source, later, frame } = frameSource(board);
    markFirstFrame(source, later);
    state.frames = Number.MAX_SAFE_INTEGER;
    frame();
    assertEquals(Reflect.get(firstFrameMark() ?? {}, "detail"), board);
  }
  clearOpenMarks();
});
