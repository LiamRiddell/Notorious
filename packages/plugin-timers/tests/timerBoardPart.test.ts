/**
 * @module
 * The timers plugin's part of an open board and its handlers (ADR-0364, #993): the part adds the
 * person's own timer to their presence and nothing while they run none, reads the timers others'
 * presence carries, tells the card which one shows, and clears it on closing only when it set it;
 * the handlers reach it through the board's port, refuse by name what acts on no timer, and a board
 * with no timers part refuses a start and changes nothing on a stop. Hostile: prototype names as
 * sessions, a closed board, and a board closing after the next one opened.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  type BoardPartHost,
  PageCommandError,
  type PluginPort,
  type PresenceEntry,
} from "@notorious/app/plugin";
import { TimerBoardPart } from "../src/timerBoardPart.ts";
import { TIMER_HANDLERS } from "../src/timerHandlers.ts";
import { ShownTimerStore } from "../src/timerShown.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

/**
 * A board host on a clock the test moves, counting the presence sends.
 */
function host(): BoardPartHost & { readonly clock: { now: number }; readonly sends: number[] } {
  const clock = { now: 0 };
  const sends: number[] = [];
  return {
    clock,
    sends,
    now: () => clock.now,
    send: () => void sends.push(clock.now),
    self: () => ({ session: "s1", name: "Sam" }),
    board: () => "01JB8Q00000000000000000BRD",
    blocks: () => [],
    selection: () => [],
    say: () => {},
    call: () => new Promise<never>(() => {}),
    // The camera and the pointer a follower reads (ADR-0373), which this part never does.
    camera: () => null,
    viewport: () => ({ width: 0, height: 0 }),
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
  };
}

/**
 * Ayo's presence carrying a running timer of `left` milliseconds.
 */
function ayo(left: number, session = "s2"): PresenceEntry {
  return {
    kind: "person",
    name: "Ayo",
    session,
    cursor: null,
    selection: [],
    timer: { left, length: 600_000, paused: false },
  };
}

/**
 * Runs one timer command's handler on `port`.
 */
function run(name: string, port: PluginPort, input: unknown = {}): void {
  const handler = TIMER_HANDLERS[name];
  assert(handler !== undefined, name);
  handler.run(input, port);
}

Deno.test("the part adds the person's own timer to presence, and nothing while they run none", () => {
  const board = host();
  const part = new TimerBoardPart(board, new ShownTimerStore());
  assertEquals(part.presence(), {});
  assert(part.change({ kind: "start", minutes: 5 }));
  assertEquals(part.presence(), { timer: { left: 300_000, length: 300_000, paused: false } });
  assertEquals(board.sends.length, 1, "a change is sent at once");
  board.clock.now = 60_000;
  assertEquals(part.presence().timer?.left, 240_000);
  part.change({ kind: "stop" });
  assertEquals(part.presence(), {});
  part.close();
});

Deno.test("the part reads others' timers and tells the card which one shows", () => {
  const shown = new ShownTimerStore();
  const part = new TimerBoardPart(host(), shown);
  let heard = 0;
  shown.subscribe(() => void (heard += 1));
  part.hear([ayo(120_000)]);
  assertEquals(shown.shown?.own, false);
  assertEquals(shown.shown?.name, "Ayo");
  part.change({ kind: "start", minutes: 1 });
  assertEquals(shown.shown?.own, true, "the person's own shows first");
  part.change({ kind: "stop" });
  part.hear([]);
  assertEquals(shown.shown, null, "Ayo left and no one runs one");
  assert(heard >= 3);
  part.close();
});

Deno.test("closing clears the card only when this board set it, so the next board keeps its timer", () => {
  const shown = new ShownTimerStore();
  const first = new TimerBoardPart(host(), shown);
  first.change({ kind: "start", minutes: 5 });
  const next = new TimerBoardPart(host(), shown);
  next.hear([ayo(90_000)]);
  assertEquals(shown.shown?.name, "Ayo");
  first.close();
  assertEquals(shown.shown?.name, "Ayo", "the closing board took nothing from the next");
  next.close();
  assertEquals(shown.shown, null);
  next.close();
  assertEquals(shown.shown, null, "closing twice changes nothing");
});

Deno.test("the handlers start, pause, resume, add a minute and stop through the board's port", () => {
  const part = new TimerBoardPart(host(), new ShownTimerStore());
  const port: PluginPort = pluginPortStandIn({
    part: (plugin) => plugin === "timers" ? part : undefined,
    selectionEdits: NO_SELECTION_EDITS,
  });
  // With no timer yet, only start and stop run; the rest are refused by name.
  for (const name of ["app.timer.pause", "app.timer.resume", "app.timer.add_minute"]) {
    assertThrows(() => run(name, port), PageCommandError, "no timer on this board");
  }
  run("app.timer.stop", port);
  run("app.timer.start", port);
  assertEquals(part.presence().timer?.length, 300_000, "5 minutes when none is asked");
  run("app.timer.start", port, { minutes: 10 });
  assertEquals(part.presence().timer?.length, 600_000);
  run("app.timer.pause", port);
  assertEquals(part.presence().timer?.paused, true);
  run("app.timer.add_minute", port);
  assertEquals(part.presence().timer?.length, 660_000);
  run("app.timer.resume", port);
  assertEquals(part.presence().timer?.paused, false);
  run("app.timer.stop", port);
  assertEquals(part.presence(), {});
  part.close();
});

/**
 * Which timer commands are offered now on `port`, in order.
 */
function offered(port: PluginPort): string[] {
  return Object.entries(TIMER_HANDLERS).flatMap(([name, handler]) =>
    handler.available === undefined || handler.available({}, port) ? [name] : []
  );
}

Deno.test("the palette offers only the timer commands that apply now (parity pass 8)", () => {
  const part = new TimerBoardPart(host(), new ShownTimerStore());
  const port: PluginPort = pluginPortStandIn({
    part: (plugin) => plugin === "timers" ? part : undefined,
    selectionEdits: NO_SELECTION_EDITS,
  });
  // No timer, then running, then paused, then stopped: each offers what can act on it.
  const always = ["app.timer.start", "app.timer.setup", "app.timer.read"];
  assertEquals(offered(port), always, "no timer: Start, its setup and Read");
  run("app.timer.start", port);
  assertEquals(offered(port), [
    ...always,
    "app.timer.pause",
    "app.timer.add_minute",
    "app.timer.stop",
  ]);
  run("app.timer.pause", port);
  assertEquals(offered(port), [
    ...always,
    "app.timer.resume",
    "app.timer.add_minute",
    "app.timer.stop",
  ]);
  run("app.timer.stop", port);
  assertEquals(offered(port), always);
  const none = pluginPortStandIn({ selectionEdits: NO_SELECTION_EDITS });
  assertEquals(offered(none), always, "no timers part: Start, which says why");
  part.close();
});

Deno.test("a board with no timers part refuses a start by name and changes nothing on a stop", () => {
  const none: PluginPort = pluginPortStandIn({
    selectionEdits: NO_SELECTION_EDITS,
  });
  assertThrows(() => run("app.timer.start", none), PageCommandError, "this board has no timers");
  assertThrows(() => run("app.timer.pause", none), PageCommandError, "this board has no timers");
  run("app.timer.stop", none);
  // Another plugin's part, or anything that is not the timers part, is no timers part.
  const other: PluginPort = pluginPortStandIn({
    part: () => ({ close: () => {} }),
    selectionEdits: NO_SELECTION_EDITS,
  });
  assertThrows(() => run("app.timer.start", other), PageCommandError);
});

Deno.test("hostile: prototype names as sessions are kept as plain data", async () => {
  const shown = new ShownTimerStore();
  const part = new TimerBoardPart(host(), shown);
  await expectPrototypeUntouched(() => {
    part.hear(PROTOTYPE_WORDS.map((word) => ayo(60_000, word)));
  });
  assert(shown.shown !== null);
  assert(PROTOTYPE_WORDS.includes(shown.shown.owner), shown.shown.owner);
  part.close();
  assertEquals(shown.shown, null);
});
