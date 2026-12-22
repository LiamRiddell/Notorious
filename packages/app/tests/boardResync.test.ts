/**
 * @module
 * The page notices when its copy of the board falls behind the board's, and puts it right
 * (parity_08, ADR-0319): a change the board answered that never arrives makes the page read the
 * board afresh (a fault injected by dropping that change on its way), and a write refused because
 * a block is gone names the block by its kind and reads the board afresh, so the page stops drawing
 * what the board no longer holds. The watch itself is tested with a stand-in clock.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import type { BoardScene, SceneBlock } from "@notorious/canvas";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import { CATCH_UP_MS, ChangeWatch } from "../src/changeWatch.ts";
import { goneRefusal } from "../src/refusalMessages.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const TOPIC = `board/${BOARD}`;

/**
 * How long the open board waits for a change it was answered: short, so the test is quick.
 */
const WATCH_MS = 40;

/**
 * The methods a write goes by.
 */
const WRITES: ReadonlySet<string> = new Set(["board.run", "board.history"]);

/**
 * A note at a place on the board, as the board sends it.
 */
function note(id: string, x = 0, y = 0, kind = "note"): SceneBlock {
  return {
    id,
    kind,
    x,
    y,
    w: 320,
    h: 180,
    title: id,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  };
}

/**
 * The board's first event, holding `blocks`, at change 1.
 */
function snapshot(blocks: readonly SceneBlock[]): BoardSnapshot {
  return {
    board: BOARD,
    seq: 1,
    blocks,
    connectors: [],
    locks: [],
    presence: [],
    session: "s1",
    results: [],
  };
}

/**
 * A scene that keeps blocks and the selection as the real one does, with the camera at the
 * board's origin on an 800 by 600 screen, and records every call.
 */
function fakeScene(calls: string[], revealed: (readonly string[])[]): BoardScene {
  // The blocks and the selection, kept as the real scene keeps them.
  const blocks = new Map<string, SceneBlock>();
  let selection: readonly string[] = [];
  const keep = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const block of list) blocks.set(String(Reflect.get(Object(block), "id")), block);
  };
  const kept = new Map<string, (values: readonly unknown[]) => unknown>([
    ["load", (values) => {
      blocks.clear();
      keep(values[0]);
    }],
    ["apply", (values) => {
      const patch: unknown = values[0];
      keep(Reflect.get(Object(patch), "blocks"));
      const removed: unknown = Reflect.get(Object(patch), "removed");
      if (Array.isArray(removed)) { for (const id of removed) blocks.delete(String(id)); }
    }],
    ["block", (values) => blocks.get(String(values[0]))],
    ["blocks", () => [...blocks.values()]],
    ["setSelection", (values) => {
      const ids: unknown = values[0];
      selection = Array.isArray(ids) ? ids.map(String) : [];
    }],
    ["revealBlocks", (values) => {
      const ids: unknown = values[0];
      revealed.push(Array.isArray(ids) ? ids.map(String) : []);
    }],
  ]);
  // Every member is a recorded call, the kept ones answered from the state above; the camera
  // and the screen are fixed.
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      // The chat seams the controller follows: it shows the preview difference and takes it away.
      if (property === "chat") return { showDifference: () => false };
      if (property === "selection") return selection;
      if (property === "connectorSelection") return [];
      if (property === "camera") return { x: 0, y: 0, zoom: 1 };
      if (property === "viewport") return { width: 800, height: 600 };
      if (property === "busy") return false;
      // What a picture of the board reads, which the board's preview paints once it is quiet.
      if (property === "drawnBlocks") return () => [...blocks.values()];
      if (property === "connectors") return () => [];
      if (property === "paths") return { get: () => undefined };
      const own = typeof property === "string" ? kept.get(property) : undefined;
      return (...values: unknown[]) => {
        calls.push(String(property));
        return own?.(values);
      };
    },
  });
  if (!isScene(scene)) throw new Error("the stand-in scene answers");
  return scene;
}

/**
 * Whether a stand-in answers the scene's members the controller calls.
 */
function isScene(value: object): value is BoardScene {
  return ["load", "apply", "setSelection", "revealBlocks"].every((member) =>
    Reflect.get(value, member) !== undefined
  );
}

/**
 * Runs `run` with the page globals a board reads while it opens, put back after.
 */
async function withPage(run: () => Promise<void>): Promise<void> {
  const names = [
    "document",
    "getComputedStyle",
    "matchMedia",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  const saved = names.map((name) =>
    [name, Object.hasOwn(globalThis, name), Reflect.get(globalThis, name)] as const
  );
  // The page's globals, set for the board and put back as they were after.
  const set = (name: string, value: unknown) => Reflect.set(globalThis, name, value);
  set("document", { documentElement: {} });
  set("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  set("matchMedia", () => ({ addEventListener: () => {}, removeEventListener: () => {} }));
  set("requestAnimationFrame", () => 0);
  set("cancelAnimationFrame", () => {});
  try {
    await run();
  } finally {
    for (const [name, had, value] of saved) {
      if (had) set(name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

/**
 * A stand-in for the board's element, 800 by 600.
 */
function hostElement(): HTMLElement {
  const box = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 };
  const host = {
    clientWidth: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ ...box, toJSON: () => box }),
    focus: () => {},
  };
  const members = ["clientWidth", "getBoundingClientRect", "focus"];
  const answers = (value: object): value is HTMLElement =>
    members.every((member) => Reflect.get(value, member) !== undefined);
  if (!answers(host)) throw new Error("the stand-in element answers");
  return host;
}

/**
 * A stand-in clock for the watch: timers run only when the test says.
 */
function manualTimers() {
  const due = new Map<number, () => void>();
  let next = 1;
  return {
    setTimer: (run: () => void) => {
      due.set(next, run);
      return next++;
    },
    clearTimer: (timer: number) => void due.delete(timer),
    pending: () => due.size,
    fire: () => {
      const runs = [...due.values()];
      due.clear();
      for (const run of runs) run();
    },
  };
}

Deno.test("change watch: a change heard in time asks for nothing", () => {
  const timers = manualTimers();
  let resyncs = 0;
  const watch = new ChangeWatch({ resync: () => resyncs++, ...timers });
  watch.loaded(4);
  watch.expect(5);
  watch.heard(5);
  assertEquals(timers.pending(), 0, "the timer stops once the change is heard");
  timers.fire();
  assertEquals(resyncs, 0);
});

Deno.test("change watch: a change that never comes reads the board afresh, once", () => {
  const timers = manualTimers();
  let resyncs = 0;
  const watch = new ChangeWatch({ resync: () => resyncs++, ...timers });
  watch.loaded(4);
  watch.expect(6);
  watch.heard(5);
  timers.fire();
  assertEquals(resyncs, 1);
  // The snapshot that answers is the board as it is, even one from before the change.
  watch.loaded(5);
  timers.fire();
  assertEquals(resyncs, 1, "never asked again in a loop");
});

Deno.test("change watch: boundary: a change already heard, none, or a newer one on its way", () => {
  const timers = manualTimers();
  let resyncs = 0;
  const watch = new ChangeWatch({ resync: () => resyncs++, ...timers });
  watch.loaded(10);
  watch.expect(10);
  watch.expect(null);
  assertEquals(timers.pending(), 0, "a change the page has, or none, is not waited for");
  watch.expect(12);
  watch.loaded(11);
  assertEquals(timers.pending(), 1, "a load before the change still waits for it");
  watch.heard(12);
  assertEquals(timers.pending(), 0);
  watch.expect(13);
  watch.close();
  timers.fire();
  assertEquals(resyncs, 0, "a closed board asks for nothing");
});

Deno.test("change watch: hostile: numbers that are no change numbers are ignored", () => {
  const timers = manualTimers();
  let resyncs = 0;
  const watch = new ChangeWatch({ resync: () => resyncs++, ...timers }, Number.NaN);
  watch.loaded(1);
  for (const value of NUMERIC_EDGES) {
    if (Number.isSafeInteger(value)) continue;
    watch.heard(value);
    watch.loaded(value);
  }
  watch.expect(2);
  for (const value of NUMERIC_EDGES) if (!Number.isSafeInteger(value)) watch.expect(value);
  timers.fire();
  assertEquals(resyncs, 1, "the one real change is still waited for and missed");
  assert(CATCH_UP_MS >= 1_000 && CATCH_UP_MS <= 10_000);
});

Deno.test("gone refusal: names the kind the page draws, a line, or nothing", () => {
  const kinds = new Map([["g1", "group"], ["s1", "sticky"]]);
  const kindOf = (id: string) => kinds.get(id);
  const drawsLine = (id: string) => id === "l1";
  assertEquals(
    goneRefusal("groups: no block g1", kindOf, drawsLine),
    "This group is no longer on the board",
  );
  assertEquals(
    goneRefusal("no block s1", kindOf, drawsLine),
    "This sticky is no longer on the board",
  );
  assertEquals(
    goneRefusal("no connector l1", kindOf, drawsLine),
    "This line is no longer on the board",
  );
  // A block the page does not draw, a line it does not draw, and text naming nothing.
  assertEquals(goneRefusal("no block zz", kindOf, drawsLine), null);
  assertEquals(goneRefusal("no connector l9", kindOf, drawsLine), null);
  for (
    const text of [
      "",
      "no layer is named x",
      "no block",
      "no block __proto__!",
      "x".repeat(100_000),
    ]
  ) {
    const said = goneRefusal(text, () => "<script>", () => false);
    assert(said === null || !said.includes("<script>"), text.slice(0, 20));
  }
});

/**
 * An open board holding `blocks`, whose core answers each write with the next of `answers`, and
 * counts the snapshots the page asked for.
 */
async function openBoard(blocks: readonly SceneBlock[], answers: unknown[]) {
  const said: string[] = [];
  let snapshots = 0;
  const core = fakeCore({
    snapshot: () => {
      snapshots++;
      return Promise.resolve({ name: "board.snapshot", data: snapshot(blocks) });
    },
    // Only the writes take the answers; whatever else the board asks while it opens gets null.
    answer: (method) => Promise.resolve(WRITES.has(method) ? answers.shift() ?? null : null),
  });
  const bridge = new Bridge(core.bindings);
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: (text: BoardMessage) => void said.push(messageText(text)),
    peers: () => {},
  };
  const scene = fakeScene([], []);
  const controller = new BoardController(
    BOARD,
    bridge,
    chrome,
    null,
    () => Promise.resolve(scene),
    taskFrames(),
    WATCH_MS,
  );
  await controller.open(hostElement());
  await settle();
  const done = () => {
    controller.close();
    bridge.stop();
  };
  return { controller, core, said, snapshots: () => snapshots, done };
}

Deno.test("board resync: fault injection: an undo's change dropped on its way is noticed and read again", async () => {
  await withPage(async () => {
    const board = await openBoard([note("s1"), note("g1", 0, 0, "group")], [
      { ok: true, seq: 2, history: { undo: 0, redo: 1 }, touched: ["g1"] },
    ]);
    try {
      assertEquals(board.snapshots(), 1);
      await board.controller.history("undo");
      // The change numbered 2 is dropped: no patch is pushed. Within the watch's time the page
      // has asked for the board again.
      await settle(WATCH_MS * 4);
      assertEquals(board.snapshots(), 2, "the page read the board afresh");
      assertEquals(board.core.following(), [TOPIC]);
    } finally {
      board.done();
    }
  });
});

Deno.test("board resync: a change that arrives in time is not read again", async () => {
  await withPage(async () => {
    const board = await openBoard([note("s1")], [{ ok: true, seq: 2, created: [] }]);
    try {
      await board.controller.run([{
        command: "board.block.move",
        input: { id: "s1", x: 5, y: 0 },
      }]);
      board.core.push(TOPIC, "board.patch", {
        board: BOARD,
        seq: 2,
        blocks: [note("s1", 5)],
        removed: [],
        connectors: [],
        disconnected: [],
      });
      await settle(WATCH_MS * 4);
      assertEquals(board.snapshots(), 1);
    } finally {
      board.done();
    }
  });
});

Deno.test("board resync: Ungroup on a group the board lost names it and reads the board again", async () => {
  await withPage(async () => {
    const board = await openBoard([note("s1"), note("g1", 0, 0, "group")], [
      { ok: false, code: "missing", message: "groups: no block g1" },
    ]);
    try {
      const ran = await board.controller.run([
        { command: "board.block.ungroup", input: { groups: ["g1"] } },
      ]);
      assertEquals(ran, false);
      assertEquals(board.said, ["This group is no longer on the board"]);
      await settle(50);
      assertEquals(board.snapshots(), 2, "the page read the board afresh at once");
    } finally {
      board.done();
    }
  });
});
