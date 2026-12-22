/**
 * @module
 * The chat's transitions (agent chat step 4, docs/features/agent-chat.md sections 7.2 to 7.4): which
 * transition each change of shape runs, and that each one is built from the ladder's tokens, uses
 * only `transform`, `opacity` and `clip-path`, runs nothing under reduced motion, can be ended where
 * it was going, and can be taken off. Stand-ins record the animations; no DOM.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { DURATION, EASING, OPACITY } from "@notorious/ui/motion";
import {
  type Animatable,
  type ChatMotionTargets,
  insetClip,
  type RunningPart,
  runTransition,
  stagger,
  transitionKind,
} from "../src/chatMotion.ts";
import { CHAT_SHAPES } from "../src/chatShape.ts";

/**
 * One recorded animation.
 */
interface Recorded {
  readonly name: string;
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  finished: boolean;
  canceled: boolean;
}

/**
 * Stand-ins that record what is animated on them, in order.
 */
function recorder(): { readonly log: Recorded[]; readonly targets: ChatMotionTargets } {
  const log: Recorded[] = [];
  const part = (name: string): Animatable => ({
    animate(keyframes, options): RunningPart {
      const entry: Recorded = { name, keyframes, options, finished: false, canceled: false };
      log.push(entry);
      return {
        finished: Promise.resolve(),
        finish: () => void (entry.finished = true),
        cancel: () => void (entry.canceled = true),
      };
    },
  });
  return {
    log,
    targets: {
      host: part("host"),
      backplate: part("backplate"),
      barShadow: part("barShadow"),
      pills: part("pills"),
      content: part("content"),
      title: part("title"),
    },
  };
}

const BAR = { x: 372, y: 662, w: 520, h: 50 };
const PANEL = { x: 364, y: 112, w: 536, h: 608 };
const COLUMN = { x: 880, y: 40, w: 400, h: 760 };

Deno.test("each change of shape runs the transition of its table", () => {
  assertEquals(transitionKind("bar", "floating"), "grow");
  assertEquals(transitionKind("floating", "bar"), "shrink");
  assertEquals(transitionKind("floating", "docked"), "move");
  assertEquals(transitionKind("docked", "floating"), "move");
  assertEquals(transitionKind("floating", "fullScreen"), "move");
  assertEquals(transitionKind("docked", "fullScreen"), "move");
  assertEquals(transitionKind("fullScreen", "docked"), "move");
  assertEquals(transitionKind("closed", "docked"), "fade-in");
  assertEquals(transitionKind("closed", "bar"), "none");
  assertEquals(transitionKind("bar", "closed"), "none");
  assertEquals(transitionKind("docked", "closed"), "fade-out");
  assertEquals(transitionKind("bar", "docked"), "fade-in");
  assertEquals(transitionKind("docked", "bar"), "fade-out");
  for (const shape of CHAT_SHAPES) assertEquals(transitionKind(shape, shape), "none");
});

Deno.test("bar to floating: the backplate grows by clip-path over duration-slow on ease-out-soft", () => {
  const { log, targets } = recorder();
  const run = runTransition("bar", "floating", targets, { from: BAR, to: PANEL }, false);
  assertEquals(run.kind, "grow");
  const backplate = log.find((entry) => entry.name === "backplate");
  assertEquals(backplate?.options.duration, DURATION["duration-slow"]);
  assertEquals(backplate?.options.easing, EASING["ease-out-soft"]);
  assertEquals(backplate?.options.delay, 0);
  const frames = backplate?.keyframes.map((frame) => String(frame["clipPath"]));
  assert(frames?.[0]?.startsWith("inset(") === true && frames[0].includes("round 16px"));
  assertEquals(frames?.[1], "inset(0px 0px 0px 0px round 24px)");
});

Deno.test("bar to floating: the shadow fades fast, then content and pills and title come in on the stagger", () => {
  const { log, targets } = recorder();
  runTransition("bar", "floating", targets, { from: BAR, to: PANEL }, false);
  const by = (name: string) => log.find((entry) => entry.name === name);
  assertEquals(by("barShadow")?.options.duration, DURATION["duration-fast"]);
  assertEquals(by("barShadow")?.keyframes.map((frame) => frame["opacity"]), [1, 0]);
  assertEquals(by("content")?.options.delay, 2 * DURATION["duration-stagger"]);
  assertEquals(by("content")?.options.duration, DURATION["duration-base"]);
  assertEquals(by("pills")?.options.delay, 3 * DURATION["duration-stagger"]);
  assertEquals(by("title")?.options.delay, 3 * DURATION["duration-stagger"]);
  assertEquals(by("title")?.options.duration, DURATION["duration-slow"]);
  assertEquals(by("title")?.options.easing, EASING["ease-out-strong"]);
  assertEquals(by("host"), undefined, "the composer's host does not move");
});

Deno.test("floating to bar: content and pills leave on ease-exit, the backplate follows, the shadow returns", () => {
  const { log, targets } = recorder();
  const run = runTransition("floating", "bar", targets, { from: PANEL, to: BAR }, false);
  assertEquals(run.kind, "shrink");
  const by = (name: string) => log.find((entry) => entry.name === name);
  assertEquals(by("content")?.options.duration, DURATION["duration-fast"]);
  assertEquals(by("content")?.options.easing, EASING["ease-exit"]);
  assertEquals(by("backplate")?.options.duration, DURATION["duration-swap"]);
  assertEquals(by("backplate")?.options.delay, DURATION["duration-fast"]);
  assertEquals(by("barShadow")?.options.delay, DURATION["duration-swap"]);
  assertEquals(by("barShadow")?.keyframes.map((frame) => frame["opacity"]), [0, 1]);
});

Deno.test("dock, undock and full screen: one composited layer moves by transform over duration-base on ease-in-out-sharp", () => {
  for (
    const [from, to, one, other] of [
      ["floating", "docked", PANEL, COLUMN],
      ["docked", "floating", COLUMN, PANEL],
      ["docked", "fullScreen", COLUMN, { x: 0, y: 40, w: 1280, h: 760 }],
    ] as const
  ) {
    const { log, targets } = recorder();
    const run = runTransition(from, to, targets, { from: one, to: other }, false);
    assertEquals(run.kind, "move");
    const host = log.find((entry) => entry.name === "host");
    assertEquals(host?.options.duration, DURATION["duration-base"]);
    assertEquals(host?.options.easing, EASING["ease-in-out-sharp"]);
    assertEquals(host?.keyframes[1]?.["transform"], "none");
    const start = String(host?.keyframes[0]?.["transform"]);
    assert(start.startsWith(`translate(${one.x - other.x}px, ${one.y - other.y}px)`), start);
  }
});

Deno.test("dock, undock and full screen: the pills settle in with the content, so the buttons never change in one frame", () => {
  const { log, targets } = recorder();
  runTransition("floating", "docked", targets, { from: PANEL, to: COLUMN }, false);
  for (const name of ["content", "pills"]) {
    const part = log.find((entry) => entry.name === name);
    assertEquals(part?.options.duration, DURATION["duration-base"], name);
    assertEquals(part?.options.easing, EASING["ease-standard"], name);
    assertEquals(part?.keyframes.map((frame) => frame["opacity"]), [OPACITY["opacity-dimmed"], 1]);
  }
});

Deno.test("floating to bar: every part that leaves is animated out, none is left to vanish (fb-mxd6igoe-fd825a)", () => {
  const { log, targets } = recorder();
  runTransition("floating", "bar", targets, { from: PANEL, to: BAR }, false);
  for (const name of ["content", "pills", "title"]) {
    const part = log.find((entry) => entry.name === name);
    assertEquals(part?.keyframes.map((frame) => frame["opacity"]), [1, 0], name);
    assertEquals(part?.options.duration, DURATION["duration-fast"], name);
  }
});

Deno.test("only transform, opacity and clip-path are ever animated, whatever the change", () => {
  const allowed = new Set(["transform", "transformOrigin", "opacity", "clipPath", "offset"]);
  for (const from of CHAT_SHAPES) {
    for (const to of CHAT_SHAPES) {
      const { log, targets } = recorder();
      runTransition(from, to, targets, { from: PANEL, to: COLUMN }, false);
      const keys = log.flatMap((entry) => entry.keyframes.flatMap((frame) => Object.keys(frame)));
      for (const key of keys) assert(allowed.has(key), `${from} to ${to} animates ${key}`);
    }
  }
});

Deno.test("opening from nothing fades in with the menu's rise, and closing fades out on ease-exit", () => {
  const entering = recorder();
  runTransition("closed", "docked", entering.targets, { from: null, to: COLUMN }, false);
  assertEquals(entering.log[0]?.options.duration, DURATION["duration-base"]);
  assertEquals(entering.log[0]?.options.easing, EASING["ease-out-strong"]);
  const leaving = recorder();
  runTransition("docked", "closed", leaving.targets, { from: COLUMN, to: null }, false);
  assertEquals(leaving.log[0]?.options.duration, DURATION["duration-swap"]);
  assertEquals(leaving.log[0]?.options.easing, EASING["ease-exit"]);
});

Deno.test("reduced motion: nothing is animated, for every change of shape, and the run is over at once", async () => {
  for (const from of CHAT_SHAPES) {
    for (const to of CHAT_SHAPES) {
      const { log, targets } = recorder();
      const run = runTransition(from, to, targets, { from: PANEL, to: COLUMN }, true);
      assertEquals(log.length, 0, `${from} to ${to}`);
      await run.finished;
    }
  }
});

Deno.test("a move with an unknown rectangle does not guess: nothing is animated", () => {
  const { log, targets } = recorder();
  runTransition("floating", "docked", targets, { from: null, to: COLUMN }, false);
  runTransition("bar", "floating", targets, { from: BAR, to: null }, false);
  assertEquals(log.length, 0);
});

Deno.test("a part the shape does not draw is skipped", () => {
  const { log, targets } = recorder();
  runTransition(
    "bar",
    "floating",
    { ...targets, pills: null, content: null, title: null, barShadow: null },
    { from: BAR, to: PANEL },
    false,
  );
  assertEquals(log.map((entry) => entry.name), ["backplate"]);
});

Deno.test("finish ends every part where it was going, and cancel takes every animation off", () => {
  const { log, targets } = recorder();
  const run = runTransition("bar", "floating", targets, { from: BAR, to: PANEL }, false);
  assertFalse(log.some((entry) => entry.finished));
  run.finish();
  assert(log.every((entry) => entry.finished));
  assertFalse(log.some((entry) => entry.canceled));
  run.cancel();
  assert(log.every((entry) => entry.canceled));
});

Deno.test("the stagger and the clip are plain arithmetic", () => {
  assertEquals(stagger(0), 0);
  assertEquals(stagger(7), 7 * DURATION["duration-stagger"]);
  assertEquals(
    insetClip({ x: 0, y: 0, w: 100, h: 100 }, { x: 10, y: 20, w: 50, h: 30 }, 8),
    "inset(20px 40px 50px 10px round 8px)",
  );
  assertEquals(
    insetClip({ x: 0, y: 0, w: 100, h: 100 }, { x: -50, y: -50, w: 500, h: 500 }, 8),
    "inset(0px 0px 0px 0px round 8px)",
    "a rectangle outside clips nothing and never goes negative",
  );
});
