/**
 * @module
 * The driver of the chat's transitions and the shape the layer draws while one runs (agent chat step
 * 4, fb-mxd6igoe-fd825a): the handshake between a change and the layer, an exit that keeps the old
 * shape, a second change while one lingers, a press during an exit, a layer that goes away mid exit
 * and one drawn again over an old change. Stand-in parts whose animations end when the test says.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { Animatable, ChatMotionTargets, RunningPart } from "../src/chatMotion.ts";
import type { ChatRect } from "../src/chatGeometry.ts";
import type { ChatShape } from "../src/chatShape.ts";
import type { ShapeChange } from "../src/chatStore.ts";
import {
  ChatTransitionDriver,
  type DriverHost,
  exitsTheOldShape,
  shapeToDraw,
} from "../src/chatTransitions.ts";

const RECT: ChatRect = { x: 0, y: 0, w: 100, h: 100 };

/**
 * One stand-in animation: it ends when `end` is called, or when `finish` is.
 */
interface Fake {
  readonly part: string;
  readonly keyframes: Keyframe[];
  ended: boolean;
  canceled: boolean;
  end(): void;
}

/**
 * Stand-in parts that record every animation and let the test end each one.
 */
function parts(): { readonly log: Fake[]; readonly targets: ChatMotionTargets } {
  const log: Fake[] = [];
  const make = (part: string): Animatable => ({
    animate(keyframes): RunningPart {
      // The animation ends when the test says so, by `end` or by `finish`, never on its own.
      let resolve: () => void = () => {};
      const finished = new Promise<void>((done) => void (resolve = done));
      const fake: Fake = {
        part,
        keyframes,
        ended: false,
        canceled: false,
        end: () => {
          fake.ended = true;
          resolve();
        },
      };
      log.push(fake);
      return { finished, finish: fake.end, cancel: () => void (fake.canceled = true) };
    },
  });
  // One stand-in per part the layer hands the motion; each one is made the same way.
  return {
    log,
    targets: {
      host: make("host"),
      backplate: make("backplate"),
      barShadow: make("barShadow"),
      pills: make("pills"),
      content: make("content"),
      title: make("title"),
    },
  };
}

/**
 * A host of the driver that records what the layer was told.
 */
function layer(targets: ChatMotionTargets | null, reduced = false) {
  const told: Array<["started" | "lingering", number | ChatShape | null]> = [];
  const host: DriverHost = {
    targets: () => targets,
    rectOf: () => RECT,
    reduced: () => reduced,
    setStarted: (id) => void told.push(["started", id]),
    setLingering: (shape) => void told.push(["lingering", shape]),
  };
  return { host, told, lastLingering: () => told.filter((one) => one[0] === "lingering").at(-1) };
}

let counter = 0;

/**
 * A change with an id no other test used, so each test has its own store history.
 */
function change(from: ChatShape, to: ChatShape): ShapeChange {
  counter += 1;
  return { id: counter, from, to };
}

/**
 * Lets pending promise callbacks run.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
}

Deno.test("an exit keeps the old shape drawn for its parts to leave: floating to the bar and every fade out, never under reduced motion", () => {
  assert(exitsTheOldShape("floating", "bar", false));
  assert(exitsTheOldShape("docked", "bar", false));
  assert(exitsTheOldShape("fullScreen", "bar", false));
  assert(exitsTheOldShape("docked", "closed", false));
  assertFalse(exitsTheOldShape("floating", "bar", true));
  assertFalse(exitsTheOldShape("docked", "closed", true));
});

Deno.test("no entrance, move or unchanged shape keeps the old shape: only an exit does", () => {
  assertFalse(exitsTheOldShape("bar", "floating", false));
  assertFalse(exitsTheOldShape("floating", "docked", false));
  assertFalse(exitsTheOldShape("docked", "fullScreen", false));
  assertFalse(exitsTheOldShape("closed", "bar", false));
  assertFalse(exitsTheOldShape("bar", "closed", false));
  assertFalse(exitsTheOldShape("floating", "floating", false));
});

Deno.test("the shape drawn: an unstarted exit answers the old shape, an unstarted move or an earlier lingering shape does not win", () => {
  const exit: ShapeChange = { id: 7, from: "floating", to: "bar" };
  const move: ShapeChange = { id: 8, from: "floating", to: "docked" };
  assertEquals(shapeToDraw(exit, 6, null, false), "floating");
  // The change a stale lingering shape meets: the new request takes over, an exit or not.
  assertEquals(shapeToDraw(exit, 6, "docked", false), "floating");
  assertEquals(shapeToDraw(move, 7, "floating", false), null);
  assertEquals(shapeToDraw(move, 6, "floating", false), null);
  // Started: the driver's shape holds, or nothing.
  assertEquals(shapeToDraw(exit, 7, "floating", false), "floating");
  assertEquals(shapeToDraw(exit, 7, null, false), null);
  assertEquals(shapeToDraw(null, 0, null, false), null);
  // Reduced motion draws the end state at once.
  assertEquals(shapeToDraw(exit, 6, null, true), null);
});

Deno.test("the handshake: a change is marked started first, then the exit asks the layer to keep the old shape", () => {
  const { targets } = parts();
  const { host, told } = layer(targets);
  const exit = change("floating", "bar");
  new ChatTransitionDriver(host, {}).begin(exit);
  assertEquals(told, [["started", exit.id], ["lingering", "floating"]]);
});

Deno.test("a move or an entrance keeps no old shape", () => {
  const { targets } = parts();
  const { host, lastLingering } = layer(targets);
  new ChatTransitionDriver(host, {}).begin(change("floating", "docked"));
  assertEquals(lastLingering(), ["lingering", null]);
});

Deno.test("an exit ends, takes its animations off and gives the layout to the new shape", async () => {
  const { log, targets } = parts();
  const { host, lastLingering } = layer(targets);
  new ChatTransitionDriver(host, {}).begin(change("floating", "bar"));
  for (const one of log) one.end();
  await settle();
  assert(log.every((one) => one.canceled));
  assertEquals(lastLingering(), ["lingering", null]);
});

Deno.test("a change whose host is not drawn is marked started and leaves nothing lingering", () => {
  const { host, told } = layer(null);
  const exit = change("floating", "bar");
  new ChatTransitionDriver(host, {}).begin(exit);
  assertEquals(told, [["started", exit.id]]);
});

Deno.test("a second change while an exit lingers takes over: the first run is canceled and its end clears nothing", async () => {
  const { log, targets } = parts();
  const { host, told } = layer(targets);
  const driver = new ChatTransitionDriver(host, {});
  driver.begin(change("floating", "bar"));
  const first = [...log];
  driver.begin(change("bar", "floating"));
  assert(first.every((one) => one.canceled), "the first run is taken off");
  const clears = told.filter((one) => one[0] === "lingering" && one[1] === null).length;
  for (const one of first) one.end();
  await settle();
  assertEquals(
    told.filter((one) => one[0] === "lingering" && one[1] === null).length,
    clears,
    "the first run's end tells the layer nothing",
  );
});

Deno.test("a press during an exit hurries it to its end state, and the exit then settles", async () => {
  const { log, targets } = parts();
  const { host, lastLingering } = layer(targets);
  const driver = new ChatTransitionDriver(host, {});
  driver.begin(change("floating", "bar"));
  driver.hurry();
  await settle();
  assert(log.every((one) => one.ended));
  assertEquals(lastLingering(), ["lingering", null]);
});

Deno.test("a column closing to the bar fades the bar in after the exit, so the bar never appears in one frame", async () => {
  const { log, targets } = parts();
  const { host, lastLingering } = layer(targets);
  new ChatTransitionDriver(host, {}).begin(change("docked", "bar"));
  const exit = log.filter((one) => one.part === "host");
  assertEquals(exit.length, 1);
  exit[0]?.end();
  await settle();
  const hosts = log.filter((one) => one.part === "host");
  assertEquals(hosts.length, 2, "the bar's arrival is a second animation of the host");
  assertEquals(hosts[1]?.keyframes.map((frame) => frame["opacity"]), [0, 1]);
  assertFalse(hosts[1]?.canceled === true, "the arrival is still on while it plays");
  assert(hosts[0]?.canceled === true, "the exit is taken off once the arrival covers it");
  assertEquals(lastLingering(), ["lingering", null]);
  hosts[1]?.end();
  await settle();
  assert(hosts[1]?.canceled === true, "and taken off when it is over");
});

Deno.test("full screen closing to the bar arrives the same way, and closing to nothing does not", async () => {
  for (const [from, to, arrivals] of [["fullScreen", "bar", 2], ["docked", "closed", 1]] as const) {
    const { log, targets } = parts();
    const { host } = layer(targets);
    new ChatTransitionDriver(host, {}).begin(change(from, to));
    log[0]?.end();
    await settle();
    assertEquals(log.filter((one) => one.part === "host").length, arrivals, `${from} to ${to}`);
  }
});

Deno.test("under reduced motion nothing lingers and the bar has no arrival", async () => {
  const { log, targets } = parts();
  const { host, lastLingering } = layer(targets, true);
  new ChatTransitionDriver(host, {}).begin(change("docked", "bar"));
  await settle();
  assertEquals(log.length, 0);
  assertEquals(lastLingering(), ["lingering", null]);
});

Deno.test("a layer that goes away mid exit takes its animations off, and a late end tells nobody (fault injection)", async () => {
  const { log, targets } = parts();
  const { host, told } = layer(targets);
  const driver = new ChatTransitionDriver(host, {});
  driver.begin(change("floating", "bar"));
  driver.dispose();
  assert(log.every((one) => one.canceled));
  const before = told.length;
  for (const one of log) one.end();
  await settle();
  // The dispose cleared the layer itself: the late end adds nothing, and no arrival starts.
  assertEquals(told.length, before);
  assertEquals(told.at(-1), ["lingering", null]);
  assertEquals(log.length, 5, "the five parts of the exit, and no arrival animation");
});

Deno.test("a layer drawn again over a change that was already played does not play its exit again", () => {
  const { log, targets } = parts();
  const store = {};
  const exit = change("floating", "bar");
  const first = layer(targets);
  new ChatTransitionDriver(first.host, store).begin(exit);
  const played = log.length;
  const again = layer(targets);
  new ChatTransitionDriver(again.host, store).begin(exit);
  assertEquals(log.length, played, "nothing is animated twice");
  assertEquals(again.told, [["started", exit.id]], "it is marked started, and nothing lingers");
});

Deno.test("a press that dispose and begin race over the same change does not leave the old shape stuck (fault injection)", async () => {
  const { log, targets } = parts();
  const { host, lastLingering } = layer(targets);
  const store = {};
  const exit = change("floating", "bar");
  const driver = new ChatTransitionDriver(host, store);
  driver.begin(exit);
  // A development double mount: the effect is cleaned up and run again over the same change.
  driver.dispose();
  driver.begin(exit);
  for (const one of log) one.end();
  await settle();
  assertEquals(lastLingering(), ["lingering", null]);
});
