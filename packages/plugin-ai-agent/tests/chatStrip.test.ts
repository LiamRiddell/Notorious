/**
 * @module
 * How the docked chat takes the window's end strip (agent chat step 4, ADR-0533): through the board
 * on screen, never also through its window port; through the port on a screen with no board; given
 * back when the chat leaves the column, when the screen changes kind, and when the layer unmounts,
 * so a failed chat leaves no strip behind. A board that refuses (still drawing) is asked again.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { WindowDockPort } from "@notorious/app/plugin";
import {
  chatBoardCount,
  chatBoardFor,
  chatBoardsVersion,
  MAX_CHAT_BOARDS,
  registerChatBoard,
  subscribeChatBoards,
} from "../src/chatBoards.ts";
import {
  type AfterLayout,
  afterNextLayout,
  ChatStrip,
  ChatStripKeeper,
  LAYOUT_FALLBACK_MS,
  type StripBoard,
} from "../src/chatStrip.ts";
import { stripPlan } from "../src/chatLayerHooks.ts";

/**
 * A window dock port that records what it was asked and grants what it is told to.
 */
function port(grant = (width: number) => width) {
  const calls: string[] = [];
  const stand: WindowDockPort = {
    reserve: (width) => {
      calls.push(`reserve ${width}`);
      return grant(width);
    },
    release: () => void calls.push("release"),
  };
  return { stand, calls };
}

/**
 * A board that records its end strip calls and accepts them unless told not to.
 */
function board(accepts = true) {
  const calls: string[] = [];
  const stand: StripBoard = {
    reserveEnd: (width, options) => {
      calls.push(`reserve ${width} ${options?.animate === true ? "animated" : "at once"}`);
      return accepts;
    },
    releaseEnd: (options) => {
      calls.push(`release ${options?.animate === true ? "animated" : "at once"}`);
      return true;
    },
  };
  return { stand, calls };
}

Deno.test("on a board the strip is the board's and the window's port is never asked", () => {
  const window = port();
  const open = board();
  const strip = new ChatStrip(window.stand);
  assert(strip.hold(400, open.stand, true));
  assertEquals(open.calls, ["reserve 400 animated"]);
  assertEquals(window.calls, []);
  assert(strip.heldByBoard);
  assertEquals(strip.width, 400);
});

Deno.test("with no board the strip is the window's port, and the screen lays out beside it at once", () => {
  const window = port();
  const strip = new ChatStrip(window.stand);
  assert(strip.hold(400, null, true));
  assertEquals(window.calls, ["reserve 400"]);
  assertFalse(strip.heldByBoard);
  assertEquals(strip.width, 400);
});

Deno.test("a width that is not above zero, or not a number, gives the strip back", () => {
  for (const bad of [0, -1, Number.NaN, Infinity, -Infinity]) {
    const window = port();
    const open = board();
    const strip = new ChatStrip(window.stand);
    strip.hold(400, open.stand, false);
    strip.hold(bad, open.stand, true);
    assertEquals(strip.width, 0, String(bad));
    assertEquals(open.calls.at(-1), "release animated", String(bad));
  }
});

Deno.test("leaving the column gives back whoever holds it, and holding nothing changes nothing", () => {
  const window = port();
  const open = board();
  const strip = new ChatStrip(window.stand);
  strip.release();
  assertEquals([window.calls, open.calls], [[], []]);
  strip.hold(400, open.stand, false);
  strip.release(true);
  assertEquals(open.calls, ["reserve 400 at once", "release animated"]);
  strip.release();
  assertEquals(open.calls.length, 2, "released once");
  strip.hold(400, null, false);
  strip.release();
  assertEquals(window.calls, ["reserve 400", "release"]);
});

Deno.test("the screen changing kind moves the hold: a board's strip is released before the window's is taken, and back", () => {
  const window = port();
  const open = board();
  const strip = new ChatStrip(window.stand);
  strip.hold(400, open.stand, false);
  strip.hold(400, null, true);
  assertEquals(open.calls, ["reserve 400 at once", "release at once"]);
  assertEquals(window.calls, ["reserve 400"]);
  strip.hold(400, open.stand, true);
  assertEquals(window.calls, ["reserve 400", "release"]);
  assertEquals(open.calls.at(-1), "reserve 400 animated");
});

Deno.test("moving to another board gives back the first board's strip", () => {
  const window = port();
  const first = board();
  const second = board();
  const strip = new ChatStrip(window.stand);
  strip.hold(400, first.stand, false);
  strip.hold(400, second.stand, false);
  assertEquals(first.calls, ["reserve 400 at once", "release at once"]);
  assertEquals(second.calls, ["reserve 400 at once"]);
});

Deno.test("a board that refuses (still drawing) holds nothing, says so, and is asked again", () => {
  const window = port();
  const drawing = board(false);
  const strip = new ChatStrip(window.stand);
  assertFalse(strip.hold(400, drawing.stand, true));
  assertEquals(strip.width, 0);
  assertFalse(strip.heldByBoard);
  strip.release();
  assertEquals(drawing.calls, ["reserve 400 animated"], "nothing was held, so nothing is released");
  const ready = board();
  assert(strip.hold(400, ready.stand, true));
});

Deno.test("a window that grants nothing (a window too narrow) holds nothing", () => {
  const strip = new ChatStrip(port(() => 0).stand);
  assertFalse(strip.hold(400, null, false));
  assertEquals(strip.width, 0);
});

Deno.test("a board with no end strip (nothing drawn) is held by the window's port instead", () => {
  const window = port();
  const strip = new ChatStrip(window.stand);
  assert(strip.hold(400, {}, false));
  assertEquals(window.calls, ["reserve 400"]);
});

Deno.test("the strip is given back when the layer unmounts, whoever holds it", () => {
  const open = board();
  const strip = new ChatStrip(port().stand);
  strip.hold(400, open.stand, true);
  strip.release(false);
  assertEquals(open.calls.at(-1), "release at once");
  assertEquals(strip.width, 0);
});

Deno.test("boards: one is found by its id, only while its part is open, and the list is bounded", () => {
  const one: StripBoard & { board(): string } = { board: () => "b-one" };
  const heard: number[] = [];
  const stop = subscribeChatBoards(() => heard.push(chatBoardsVersion()));
  const leave = registerChatBoard(one);
  assertEquals(chatBoardFor("b-one"), one);
  assertEquals(chatBoardFor("b-other"), null);
  assertEquals(chatBoardFor(null), null);
  leave();
  leave();
  assertEquals(chatBoardFor("b-one"), null);
  assertEquals(heard.length, 2, "told once when it came and once when it went");
  stop();
  const leaves = Array.from(
    { length: MAX_CHAT_BOARDS + 4 },
    (_, at) => registerChatBoard({ board: () => `many-${at}` }),
  );
  assertEquals(chatBoardCount(), MAX_CHAT_BOARDS);
  assertEquals(chatBoardFor(`many-${MAX_CHAT_BOARDS + 1}`), null);
  for (const give of leaves) give();
  assertEquals(chatBoardCount(), 0);
});

Deno.test("a board's part registers its host with the chat while it lives and gives it back when the board closes", async () => {
  const { AiAgentPart } = await import("../src/aiAgentPart.ts");
  const host = { board: () => "b-part" };
  const part = new AiAgentPart(host);
  assertEquals(chatBoardFor("b-part"), host);
  part.close();
  assertEquals(chatBoardFor("b-part"), null);
  part.close();
  const without = new AiAgentPart();
  without.close();
  assertEquals(chatBoardCount(), 0);
});

Deno.test("while a board's frame is missing for a moment a wanted hold is left as it is, and a release is not", () => {
  assertEquals(stripPlan(400, true), "skip");
  assertEquals(stripPlan(0, true), "hold");
  assertEquals(stripPlan(400, false), "hold");
  assertEquals(stripPlan(0, false), "hold");
});

Deno.test("a hold the board refused while it drew is taken when it is asked again", () => {
  let drawn = false;
  const calls: number[] = [];
  const board: StripBoard = {
    reserveEnd: (width) => {
      calls.push(width);
      return drawn;
    },
    releaseEnd: () => true,
  };
  const strip = new ChatStrip(port().stand);
  assertFalse(strip.hold(400, board, false));
  drawn = true;
  assert(strip.hold(400, board, false));
  assertEquals(calls, [400, 400]);
  assert(strip.heldByBoard);
  assert(strip.hold(400, board, false));
  assertEquals(calls, [400, 400], "held at this width already: the board is not asked again");
  assert(strip.hold(450, board, false));
  assertEquals(calls, [400, 400, 450]);
});

/**
 * A scheduler a test runs by hand, standing for the window's layout.
 */
function layout() {
  const waiting: (() => void)[] = [];
  return {
    after: (run: () => void) => void waiting.push(run),
    settle: () => {
      for (const run of waiting.splice(0)) run();
    },
    get waiting() {
      return waiting.length;
    },
  };
}

Deno.test("a chat docked before its board: the window's share is given back, the board is asked after the layout (#3175)", () => {
  const window = port();
  const open = board();
  const laid = layout();
  const strip = new ChatStrip(window.stand, laid.after);
  assert(strip.hold(400, null, false));
  assertEquals(window.calls, ["reserve 400"]);
  assert(strip.hold(400, open.stand, false), "the hold is on its way");
  assertEquals(window.calls, ["reserve 400", "release"]);
  assertEquals(open.calls, [], "the board is not asked before the window has laid out");
  assertFalse(strip.heldByBoard);
  laid.settle();
  assertEquals(open.calls, ["reserve 400 at once"]);
  assert(strip.heldByBoard);
  assertEquals(strip.width, 400);
});

Deno.test("the board reads the canvas at its full width: a canvas that the window has laid out, not the one the strip narrowed (#3175)", () => {
  const room = 1_184;
  let strip400 = 0;
  const window: WindowDockPort = {
    reserve: (width) => (strip400 = width),
    release: () => void (strip400 = 0),
  };
  // The canvas takes the room the strip left only when the layout runs.
  let canvas = room;
  const laid = layout();
  const readings: number[] = [];
  const open: StripBoard = {
    reserveEnd: () => {
      readings.push(canvas);
      return true;
    },
    releaseEnd: () => true,
  };
  const strip = new ChatStrip(window, (run) =>
    laid.after(() => {
      canvas = room - strip400;
      run();
    }));
  strip.hold(400, null, false);
  canvas = room - strip400;
  assertEquals(canvas, 784);
  strip.hold(400, open, false);
  laid.settle();
  assertEquals(readings, [1_184], "the board refits from the whole canvas, not 784");
});

Deno.test("asked again while it waits for the layout, the move is left alone: the board is asked once", () => {
  const window = port();
  const open = board();
  const laid = layout();
  const strip = new ChatStrip(window.stand, laid.after);
  strip.hold(400, null, false);
  strip.hold(400, open.stand, false);
  assert(strip.hold(400, open.stand, false));
  assert(strip.hold(400, open.stand, false));
  assertEquals(open.calls, []);
  assertEquals(laid.waiting, 1);
  laid.settle();
  assertEquals(open.calls, ["reserve 400 at once"]);
});

Deno.test("the strip given back, or the width changed, while it waits for the layout: the old move is dropped", () => {
  const window = port();
  const open = board();
  const laid = layout();
  const strip = new ChatStrip(window.stand, laid.after);
  strip.hold(400, null, false);
  strip.hold(400, open.stand, false);
  strip.release(false);
  laid.settle();
  assertEquals(open.calls, [], "a chat that left the column is not docked by a late move");
  const again = board();
  const second = layout();
  const next = new ChatStrip(window.stand, second.after);
  next.hold(400, null, false);
  next.hold(400, again.stand, false);
  next.hold(320, again.stand, false);
  assertEquals(again.calls, [], "the new width waits for the layout too, it is not asked at once");
  second.settle();
  assertEquals(again.calls, ["reserve 320 at once"], "only the latest width is asked");
});

Deno.test("a width asked again and again while the move waits: the board is asked once, at the last width (#3745)", () => {
  const window = port();
  const open = board();
  const laid = layout();
  const strip = new ChatStrip(window.stand, laid.after);
  strip.hold(400, null, false);
  strip.hold(400, open.stand, false);
  for (const width of [300, 400, 294, 392]) assert(strip.hold(width, open.stand, false));
  assertEquals(open.calls, []);
  assertEquals(laid.waiting, 1);
  laid.settle();
  assertEquals(open.calls, ["reserve 392 at once"]);
  assertEquals(strip.width, 392);
  // Hostile widths while it waits give the strip back instead of being asked.
  const other = board();
  const later = layout();
  const next = new ChatStrip(window.stand, later.after);
  next.hold(400, null, false);
  next.hold(400, other.stand, false);
  next.hold(Number.NaN, other.stand, false);
  later.settle();
  assertEquals(
    other.calls,
    [],
    "a width that is not a number gives the strip back, nothing is asked",
  );
});

Deno.test("a board that refuses after the wait holds nothing and is asked again by the next call", () => {
  const window = port();
  const open = board(false);
  const laid = layout();
  const strip = new ChatStrip(window.stand, laid.after);
  strip.hold(400, null, false);
  strip.hold(400, open.stand, false);
  laid.settle();
  assertFalse(strip.heldByBoard);
  assertEquals(strip.width, 0);
  assertFalse(strip.hold(400, open.stand, false));
  assertEquals(open.calls.length, 2);
});

Deno.test("a window with no frames waits a short delay, and a page with frames waits two", async () => {
  let ran = 0;
  afterNextLayout(() => void ran++);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assertEquals(ran, 1);
});

/**
 * Stands for the layer: asks through the keeper the way the hook's effect does, and asks again
 * when the keeper signals a retry, the way the hook's reducer re-runs the effect.
 */
function layer(window: WindowDockPort, after: AfterLayout) {
  let current: { width: number; board: StripBoard | null } = { width: 0, board: null };
  let retries = 0;
  const keeper: ChatStripKeeper = new ChatStripKeeper(window, after, () => {
    retries++;
    keeper.ask(current.width, current.board, false);
  });
  return {
    keeper,
    ask: (width: number, target: StripBoard | null) => {
      current = { width, board: target };
      keeper.ask(width, target, false);
    },
    get retries() {
      return retries;
    },
  };
}

Deno.test("a refusal after the layout wait reaches the layer, which asks again and, refused, waits for the board's next frame", () => {
  const window = port();
  const open = board(false);
  const laid = layout();
  const stage = layer(window.stand, laid.after);
  stage.ask(400, null);
  stage.ask(400, open.stand);
  assertEquals(stage.keeper.keyFor("frame 1"), "", "nothing refused yet");
  laid.settle();
  assertEquals(stage.retries, 1, "the late refusal is signaled");
  assertEquals(open.calls.length, 2, "the layer asked the board again");
  assertEquals(
    stage.keeper.keyFor("frame 1"),
    "frame 1",
    "a refusal is outstanding, so a new frame asks",
  );
  assertFalse(stage.keeper.strip.heldByBoard);
});

Deno.test("a refusal after the wait that the board then accepts on the retry ends held and quiet", () => {
  const window = port();
  let accepts = false;
  const calls: string[] = [];
  const flaky: StripBoard = {
    reserveEnd: (width) => {
      calls.push(`reserve ${width}`);
      const taken = accepts;
      accepts = true;
      return taken;
    },
    releaseEnd: () => true,
  };
  const laid = layout();
  const stage = layer(window.stand, laid.after);
  stage.ask(400, null);
  stage.ask(400, flaky);
  laid.settle();
  assertEquals(calls, ["reserve 400", "reserve 400"]);
  assert(stage.keeper.strip.heldByBoard);
  assertEquals(stage.keeper.keyFor("frame 2"), "", "taken, so no new frame asks");
});

Deno.test("the board replaced while the move waits: the first board is never asked, the second once", () => {
  const window = port();
  const first = board();
  const second = board();
  const laid = layout();
  const strip = new ChatStrip(window.stand, laid.after);
  strip.hold(400, null, false);
  strip.hold(400, first.stand, false);
  strip.hold(400, second.stand, false);
  laid.settle();
  assertEquals(first.calls, []);
  assertEquals(second.calls, ["reserve 400 at once"]);
  assert(strip.heldByBoard);
});

Deno.test("the board gone while the move waits: the window's port holds, and the stale wait changes nothing", () => {
  const window = port();
  const gone = board();
  const laid = layout();
  const strip = new ChatStrip(window.stand, laid.after);
  strip.hold(400, null, false);
  strip.hold(400, gone.stand, false);
  strip.hold(400, null, false);
  laid.settle();
  assertEquals(gone.calls, []);
  assertEquals(window.calls, ["reserve 400", "release", "reserve 400"]);
  assertFalse(strip.heldByBoard);
  assertEquals(strip.width, 400);
});

Deno.test("released and held again straight away while a move waits: the new hold stands and the old wait is dropped", () => {
  const window = port();
  const open = board();
  const laid = layout();
  const strip = new ChatStrip(window.stand, laid.after);
  strip.hold(400, null, false);
  strip.hold(400, open.stand, false);
  strip.release(false);
  assert(strip.hold(400, open.stand, false));
  laid.settle();
  assertEquals(open.calls, ["reserve 400 at once"], "asked once, by the new hold");
  assert(strip.heldByBoard);
  strip.release(false);
  laid.settle();
  assertFalse(strip.heldByBoard);
});

Deno.test("a page with animation frames runs the move after the second frame, once, and not by the timer", async () => {
  const frames: (() => void)[] = [];
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    frames.push(() => callback(0));
    return frames.length;
  };
  try {
    let ran = 0;
    afterNextLayout(() => void ran++);
    assertEquals(ran, 0);
    frames.splice(0).forEach((frame) => frame());
    assertEquals(ran, 0, "one frame is not enough");
    frames.splice(0).forEach((frame) => frame());
    assertEquals(ran, 1);
    await new Promise((resolve) => setTimeout(resolve, LAYOUT_FALLBACK_MS + 60));
    assertEquals(ran, 1, "the timer was canceled and does not run it again");
  } finally {
    globalThis.requestAnimationFrame = original;
  }
});

Deno.test("a hidden page runs no frames: the timer runs the move once", async () => {
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  try {
    let ran = 0;
    afterNextLayout(() => void ran++);
    assertEquals(ran, 0);
    await new Promise((resolve) => setTimeout(resolve, LAYOUT_FALLBACK_MS + 80));
    assertEquals(ran, 1);
  } finally {
    globalThis.requestAnimationFrame = original;
  }
});
