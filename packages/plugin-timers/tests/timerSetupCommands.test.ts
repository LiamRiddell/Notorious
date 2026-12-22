/**
 * @module
 * `app.timer.start` with seconds, `app.timer.setup` and `app.timer.read` on a board (#1908): a
 * start of 1 minute 30 seconds runs for 90 seconds, a length under 10 seconds or over 6 hours is
 * refused by name and starts nothing, setup opens the popover or, with the person's own timer
 * running, asks for focus on the island, and read says the timer in the board's live region
 * without changing it. Hostile: fractions, negative and oversized values, prototype names, a board
 * with no timers part.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type BoardPartHost,
  PageCommandError,
  type PluginPort,
  type PresenceEntry,
} from "@notorious/app/plugin";
import { pluginPortStandIn } from "#plugin-port";
import { TimerBoardPart } from "../src/timerBoardPart.ts";
import { TIMER_HANDLERS } from "../src/timerHandlers.ts";
import { ShownTimerStore } from "../src/timerShown.ts";
import { TIMER_SETUP } from "../src/timerSetupStore.ts";

/**
 * A board host on a clock the test moves, recording what is announced.
 */
function host(): BoardPartHost & { readonly clock: { now: number }; readonly spoken: string[] } {
  const clock = { now: 0 };
  const spoken: string[] = [];
  // The camera and pointer a follower reads (ADR-0373) are none: this part never reads them.
  return {
    clock,
    spoken,
    now: () => clock.now,
    send: () => {},
    self: () => ({ session: "s1", name: "Sam" }),
    board: () => "01JB8Q00000000000000000BRD",
    blocks: () => [],
    selection: () => [],
    say: () => {},
    announce: (words) => void spoken.push(words),
    call: () => new Promise<never>(() => {}),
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
 * A port holding `part`.
 */
function portOf(part: TimerBoardPart): PluginPort {
  return pluginPortStandIn({ part: (plugin) => plugin === "timers" ? part : undefined });
}

/**
 * Runs a timer command's handler.
 */
function run(name: string, input: unknown, port: PluginPort): void {
  const handler = TIMER_HANDLERS[name];
  assert(handler !== undefined, name);
  handler.run(input, port);
}

Deno.test("start: 1 minute 30 seconds runs for 90 seconds, and closes the setup", () => {
  const part = new TimerBoardPart(host(), new ShownTimerStore());
  TIMER_SETUP.setOpen(true);
  run("app.timer.start", { minutes: 1, seconds: 30 }, portOf(part));
  assertEquals(part.presence().timer?.length, 90_000);
  assertEquals(TIMER_SETUP.state.open, false);
  run("app.timer.start", { seconds: 45 }, portOf(part));
  assertEquals(part.presence().timer?.length, 45_000);
  run("app.timer.start", {}, portOf(part));
  assertEquals(part.presence().timer?.length, 300_000);
  run("app.timer.start", { minutes: 360 }, portOf(part));
  assertEquals(part.presence().timer?.length, 21_600_000);
  part.close();
});

Deno.test("start: 5 seconds and 6 hours 1 second are refused by name and start nothing", () => {
  const part = new TimerBoardPart(host(), new ShownTimerStore());
  for (
    const input of [{ seconds: 5 }, { minutes: 0 }, { minutes: 0, seconds: 9 }, {
      minutes: 360,
      seconds: 1,
    }]
  ) {
    assertThrows(
      () => run("app.timer.start", input, portOf(part)),
      PageCommandError,
      "a timer runs from 10 seconds to 6 hours",
    );
  }
  assertEquals(part.presence(), {});
  part.close();
});

Deno.test("start: fractions, negatives, text and prototype names are refused before anything runs", () => {
  const part = new TimerBoardPart(host(), new ShownTimerStore());
  const port = portOf(part);
  const hostile = [
    { seconds: 1.5 },
    { seconds: -1 },
    { seconds: 60 },
    { minutes: -1 },
    { minutes: 361 },
    { minutes: "5", seconds: "0" },
    { seconds: Number.NaN },
    { seconds: Number.POSITIVE_INFINITY },
    { hours: 1 },
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
  ];
  for (const input of hostile) {
    assertThrows(() => run("app.timer.start", input, port));
  }
  assertEquals(part.presence(), {});
  part.close();
});

Deno.test("setup: opens the popover, or with the person's own timer running asks for focus", () => {
  const part = new TimerBoardPart(host(), new ShownTimerStore());
  const port = portOf(part);
  TIMER_SETUP.setOpen(false);
  const asked = TIMER_SETUP.state.focusAsked;
  run("app.timer.setup", {}, port);
  assertEquals(TIMER_SETUP.state.open, true);
  assertEquals(TIMER_SETUP.state.focusAsked, asked);
  run("app.timer.start", { minutes: 2 }, port);
  run("app.timer.setup", {}, port);
  assertEquals(TIMER_SETUP.state, { open: false, focusAsked: asked + 1 });
  // Someone else's timer is not the person's: the setup opens.
  part.change({ kind: "stop" });
  part.hear([ayo(120_000)]);
  run("app.timer.setup", {}, port);
  assertEquals(TIMER_SETUP.state.open, true);
  TIMER_SETUP.setOpen(false);
  part.close();
});

Deno.test("setup and read: a board with no timers part refuses by name", () => {
  const none = pluginPortStandIn({});
  for (const name of ["app.timer.setup", "app.timer.read"]) {
    assertThrows(() => run(name, {}, none), PageCommandError, "this board has no timers");
  }
});

/**
 * Ayo's presence carrying a running timer of `left` milliseconds.
 */
function ayo(left: number): PresenceEntry {
  return {
    kind: "person",
    name: "Ayo",
    session: "s2",
    cursor: null,
    selection: [],
    timer: { left, length: 600_000, paused: false },
  };
}

Deno.test("read: says the time left, whether it is paused and whose it is, and changes nothing", () => {
  const board = host();
  const part = new TimerBoardPart(board, new ShownTimerStore());
  const port = portOf(part);
  run("app.timer.read", {}, port);
  run("app.timer.start", { minutes: 4, seconds: 30 }, port);
  board.clock.now = 30_000;
  run("app.timer.read", {}, port);
  run("app.timer.pause", {}, port);
  run("app.timer.read", {}, port);
  part.change({ kind: "stop" });
  part.hear([ayo(90_000)]);
  run("app.timer.read", {}, port);
  assertEquals(board.spoken, [
    "No timer on this board",
    "4 minutes left, started by you",
    "4 minutes left, paused, started by you",
    "1 minute and 30 seconds left, started by Ayo",
  ]);
  part.close();
});

Deno.test("read: a name shaped like markup is only said, and a host with no live region is survived", () => {
  const board = host();
  const part = new TimerBoardPart(board, new ShownTimerStore());
  part.hear([{ ...ayo(60_000), name: "<img src=x onerror=alert(1)>" }]);
  run("app.timer.read", {}, portOf(part));
  assert(board.spoken[0]?.includes("<img src=x onerror=alert(1)>"));
  const silent = { ...host(), announce: undefined };
  const quiet = new TimerBoardPart(silent, new ShownTimerStore());
  run("app.timer.read", {}, portOf(quiet));
  assertEquals(silent.spoken, []);
  part.close();
  quiet.close();
});
