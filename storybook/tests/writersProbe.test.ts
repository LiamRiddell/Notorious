/// <reference lib="dom" />
/**
 * @module
 * Tests for the others-writing half of the performance probe (#270): the harness's sink that
 * hands others' changes on once a frame, merged (../harness/drawLog.ts), the fake board's quick
 * path for someone moving one block, and the probe's readings (../scripts/writersProbe.ts).
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { DrawLog, frameBatchedSink, MOST_LOGGED } from "../harness/drawLog.ts";
import { FakeBoard } from "../harness/fakeBoard/fakeBoard.ts";
import { type ScenePatch } from "../harness/fakeBoard/fakeBoardTypes.ts";
import {
  HIGHLIGHT_HOLD_END_MS,
  HIGHLIGHT_IDS,
  type HighlightHoldMeasurement,
  rankOf,
  RENAMES,
  type WritersMeasurement,
  writersReport,
} from "../scripts/writersProbe.ts";

/**
 * A note at a place.
 */
function note(id: string, x = 0, kind = "note"): SceneBlock {
  return {
    id,
    kind,
    x,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A patch moving one block.
 */
function moved(block: SceneBlock, seq: number): ScenePatch {
  return {
    seq,
    blocks: [block],
    removed: [],
    removedBy: [],
    connectors: [],
    disconnected: [],
  };
}

/**
 * A sink recording what reaches it, and a frame host whose frames run when the test says.
 */
function recording() {
  const applied: ScenePatch[] = [];
  const calls: string[] = [];
  let due: (() => void)[] = [];
  const sink = {
    apply: (patch: ScenePatch) => applied.push(patch),
    setSelection: () => calls.push("select"),
    clearPending: () => calls.push("clear"),
  };
  const host = {
    beforeFrame(work: () => void) {
      due.push(work);
      return () => due = due.filter((one) => one !== work);
    },
  };
  const frame = () => {
    const now = due;
    due = [];
    for (const work of now) work();
  };
  return { applied, calls, sink, host, frame };
}

Deno.test("batched sink: a frame's patches reach the scene as one, each block where it ended", () => {
  const { applied, sink, host, frame } = recording();
  const log = new DrawLog();
  const batched = frameBatchedSink(sink, host, log);
  for (let step = 0; step < 20; step++) {
    batched.apply(moved(note(`b${step % 5}`, step), step));
  }
  assertEquals(applied, []);
  frame();
  assertEquals(applied.length, 1);
  assertEquals(applied[0]?.seq, 19);
  assertEquals(applied[0]?.blocks.map((block) => [block.id, block.x]), [
    ["b0", 15],
    ["b1", 16],
    ["b2", 17],
    ["b3", 18],
    ["b4", 19],
  ]);
  assertEquals(log.applies.map((apply) => apply.patches), [20]);
  frame();
  assertEquals(applied.length, 1, "an empty frame applies nothing");
});

Deno.test("batched sink: a selection or a refusal hands on what waits first", () => {
  const { applied, calls, sink, host, frame } = recording();
  const batched = frameBatchedSink(sink, host, new DrawLog());
  batched.apply(moved(note("a"), 1));
  batched.setSelection(["a"]);
  assertEquals([applied.length, calls], [1, ["select"]]);
  batched.apply(moved(note("a", 5), 2));
  batched.clearPending();
  assertEquals([applied.length, calls], [2, ["select", "clear"]]);
  frame();
  assertEquals(
    applied.length,
    2,
    "nothing left for the frame asked for earlier",
  );
});

Deno.test("draw log: keeps at most MOST_LOGGED of each, and forgets on clear", () => {
  const log = new DrawLog();
  for (let index = 0; index < MOST_LOGGED + 10; index++) {
    log.card(`c${index}`);
    log.apply({ at: index, ms: 1, patches: 1 });
  }
  assertEquals([log.cards.length, log.applies.length], [
    MOST_LOGGED,
    MOST_LOGGED,
  ]);
  log.clear();
  assertEquals([log.cards.length, log.applies.length], [0, 0]);
});

Deno.test("fake board: someone moving one block reaches the scene as one patch, others take the full path", () => {
  const board = new FakeBoard({
    blocks: [note("a"), note("f", 0, "frame")],
    connectors: [],
    results: [],
  });
  const patches: ScenePatch[] = [];
  board.attach({
    apply: (patch) => patches.push(patch),
    setSelection: () => {},
    clearPending: () => {},
  });
  assert(
    board.remote([{
      command: "board.block.move",
      input: { id: "a", x: 40, y: 7 },
    }], "W"),
  );
  assertEquals(board.block("a")?.x, 40);
  assertEquals(
    patches.at(-1)?.blocks.map((block) => [block.id, block.x, block.y]),
    [["a", 40, 7]],
  );
  // A frame, a missing block and positions that are not numbers take the full path.
  assert(
    board.remote([{
      command: "board.block.move",
      input: { id: "f", x: 1, y: 1 },
    }], "W"),
  );
  assertEquals(board.block("f")?.x, 1);
  assert(
    !board.remote([{
      command: "board.block.move",
      input: { id: "none", x: 1, y: 1 },
    }]),
  );
  for (const [index, value] of [...NUMERIC_EDGES, ...VALUE_EDGES].entries()) {
    if (
      typeof value === "number" && Number.isFinite(value) &&
      Math.abs(value) <= 1e9
    ) continue;
    board.remote([{
      command: "board.block.move",
      input: { id: "a", x: value, y: 0 },
    }]);
    assertEquals(board.block("a")?.x, 40, `value ${index}`);
  }
});

Deno.test("writers probe: ranks of what was measured, and nothing measured never passes", () => {
  assertEquals(rankOf([3, 1, 2], 0.5), 2);
  assertEquals(rankOf([3, 1, 2], 1), 3);
  assertEquals(rankOf([], 0.95), Number.POSITIVE_INFINITY);
  // A run that met every budget, then each way it can fall short.
  const budgets = {
    budgets: [
      { id: "page.frame-apply", limit: 4, kind: "max", unit: "ms" },
      { id: "page.card-commit", limit: 2, kind: "max", unit: "ms" },
      { id: "canvas.keystroke", limit: 16, kind: "max", unit: "ms" },
      { id: "canvas.card-move.style-writes", limit: 0.5, kind: "max", unit: "count" },
    ],
  };
  const good: WritersMeasurement = {
    started: true,
    frames: undefined,
    applies: [0.2, 0.3],
    merged: [20, 20],
    commits: Array.from({ length: RENAMES }, () => 0.4),
    drawnAlone: true,
    cardStyleWrites: 0,
    typing: { keystrokes: 30, p95Ms: 12, longestMs: 13 },
  };
  const passes = (run: WritersMeasurement) => {
    const listed: unknown = writersReport(budgets, run)["budgets"];
    return Array.isArray(listed) ? listed.map((one) => Reflect.get(Object(one), "passes")) : [];
  };
  assertEquals(passes(good), [true, true, true, true]);
  assertEquals(passes({ ...good, drawnAlone: false }), [false, false, false, false]);
  assertEquals(passes({ ...good, started: false }), [false, false, false, false]);
  assertEquals(passes({ ...good, commits: [] }), [true, false, true, true]);
  assertEquals(passes({ ...good, applies: [9] }), [false, true, true, true]);
  // A card's style attribute written even once fails; so does a count that could not be taken.
  assertEquals(passes({ ...good, cardStyleWrites: 1 }), [true, true, true, false]);
  assertEquals(passes({ ...good, cardStyleWrites: 2_000 }), [true, true, true, false]);
  assertEquals(passes({ ...good, cardStyleWrites: null }), [true, true, true, false]);
});

Deno.test("writers probe: the held highlight counts only when it asked for no frame and the camera moved", () => {
  const budgets = {
    budgets: [{ id: "canvas.pan-zoom.fps", limit: 60, kind: "min", unit: "fps" }],
  };
  const frames = (lowestFps: number) => ({
    frames: 90,
    durationMs: 1_500,
    meanFps: 60,
    lowestFps,
    p95FrameMs: 17,
    p99FrameMs: 18,
    longestFrameMs: 20,
  });
  const hold: HighlightHoldMeasurement = {
    accepted: true,
    ids: HIGHLIGHT_IDS,
    pan: {
      frames: frames(120),
      before: { x: 0, y: 0, zoom: 0.5 },
      after: { x: 40, y: 30, zoom: 0.5 },
    },
    framesAsked: 0,
    endedAtMs: 2_000,
  };
  const base: WritersMeasurement = {
    started: true,
    frames: undefined,
    applies: [0.2],
    merged: [20],
    commits: Array.from({ length: RENAMES }, () => 0.4),
    drawnAlone: true,
    cardStyleWrites: 0,
    typing: { keystrokes: 30, p95Ms: 12, longestMs: 13 },
  };
  const budgetsOf = (run: WritersMeasurement): Record<string, unknown>[] => {
    const listed: unknown = writersReport(
      { budgets: [...budgets.budgets, ...DEFAULT_ROWS] },
      run,
    )["budgets"];
    return Array.isArray(listed) ? listed.filter((one) => typeof one === "object") : [];
  };
  const held = (change: Partial<HighlightHoldMeasurement>) =>
    budgetsOf({ ...base, highlightHold: { ...hold, ...change } }).at(-1);
  // Not measured: no row. Measured and good: the pan's row, with the case and the frames asked.
  assertEquals(budgetsOf(base).length, 4);
  const good = held({});
  assertEquals(good?.["id"], "canvas.pan-zoom.fps");
  assertEquals(good?.["case"], "highlight held, 10,000 ids, writers on");
  assertEquals(good?.["reading"], 120);
  assertEquals(good?.["framesAsked"], 0);
  assertEquals(good?.["passes"], true);
  // Every way a run can fall short of what it says.
  assertEquals(held({ framesAsked: 1 })?.["passes"], false);
  assertEquals(held({ framesAsked: null })?.["passes"], false);
  assertEquals(held({ accepted: false })?.["passes"], false);
  assertEquals(held({ ids: HIGHLIGHT_IDS - 1 })?.["passes"], false);
  assertEquals(held({ endedAtMs: HIGHLIGHT_HOLD_END_MS })?.["passes"], false);
  assertEquals(held({ endedAtMs: null })?.["passes"], false);
  assertEquals(held({ pan: { ...hold.pan, after: hold.pan.before } })?.["passes"], false);
  assertEquals(held({ pan: { ...hold.pan, frames: frames(40) } })?.["passes"], false);
  assertEquals(
    budgetsOf({ ...base, started: false, highlightHold: hold }).at(-1)?.["passes"],
    false,
  );
});

/**
 * The writers' own four budgets, so a report has rows beside the highlight's.
 */
const DEFAULT_ROWS = [
  { id: "page.frame-apply", limit: 4, kind: "max", unit: "ms" },
  { id: "page.card-commit", limit: 2, kind: "max", unit: "ms" },
  { id: "canvas.keystroke", limit: 16, kind: "max", unit: "ms" },
  { id: "canvas.card-move.style-writes", limit: 0.5, kind: "max", unit: "count" },
];
