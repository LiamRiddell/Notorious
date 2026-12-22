import { assert, assertAlmostEquals, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  type AnimatedSurface,
  animateSurface,
  bezierPoints,
  canvasMotion,
  cascadeDelay,
  cubicBezier,
  DURATION,
  EASING,
  isMotionKind,
  motion,
  MOTION_KINDS,
  MotionPolicy,
  type MotionRoot,
  REDUCED_MOTION_ATTRIBUTE,
  type RunningMotion,
  type SystemMotionQuery,
} from "../motion.ts";

/**
 * A system query whose answer a test changes, telling its listeners as `matchMedia` does.
 */
class FakeQuery implements SystemMotionQuery {
  matches: boolean;
  readonly listeners = new Set<() => void>();
  constructor(matches: boolean) {
    this.matches = matches;
  }
  addEventListener(_type: "change", listener: () => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "change", listener: () => void): void {
    this.listeners.delete(listener);
  }
  change(matches: boolean): void {
    this.matches = matches;
    for (const listener of this.listeners) listener();
  }
}

/**
 * A root that remembers whether it carries the attribute.
 */
class FakeRoot implements MotionRoot {
  readonly marked = new Set<string>();
  toggleAttribute(name: string, force: boolean): boolean {
    if (force) this.marked.add(name);
    else this.marked.delete(name);
    return force;
  }
}

/**
 * A running motion a test finishes or that a later motion cancels.
 */
class FakeMotion implements RunningMotion {
  playState = "running";
  committed = false;
  readonly finished: Promise<unknown>;
  #end: (value: unknown) => void = () => {};
  #abort: (error: unknown) => void = () => {};
  constructor() {
    this.finished = new Promise((resolve, reject) => {
      this.#end = resolve;
      this.#abort = reject;
    });
  }
  commitStyles(): void {
    this.committed = true;
  }
  cancel(): void {
    if (this.playState === "running") this.#abort(new DOMException("canceled", "AbortError"));
    this.playState = "idle";
  }
  finish(): void {
    this.playState = "finished";
    this.#end(this);
  }
}

/**
 * A surface that records every motion it is asked to run.
 */
class FakeSurface implements AnimatedSurface {
  readonly style = { transformOrigin: "" };
  readonly runs: {
    keyframes: Keyframe[];
    options: KeyframeAnimationOptions;
    motion: FakeMotion;
  }[] = [];
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): FakeMotion {
    const running = new FakeMotion();
    this.runs.push({ keyframes, options, motion: running });
    return running;
  }
}

const policy = (system = false) => {
  const query = new FakeQuery(system);
  const root = new FakeRoot();
  return { query, root, policy: new MotionPolicy({ query, root }) };
};

Deno.test("motion policy: follows the system until a setting is chosen, and marks the root", () => {
  const { query, root, policy: reduce } = policy(false);
  assert(!reduce.reduced());
  assert(!root.marked.has(REDUCED_MOTION_ATTRIBUTE));
  query.change(true);
  assert(reduce.reduced(), "System follows the system");
  assert(root.marked.has(REDUCED_MOTION_ATTRIBUTE));
  reduce.choose("off");
  assert(!reduce.reduced(), "Off keeps motion whatever the system says");
  assert(!root.marked.has(REDUCED_MOTION_ATTRIBUTE));
  query.change(false);
  reduce.choose("on");
  assert(reduce.reduced(), "On reduces it whatever the system says");
  assertEquals(reduce.choice(), "on");
});

Deno.test("motion policy: tells its listeners only when the answer changes, until they stop", () => {
  const { query, policy: reduce } = policy(false);
  let heard = 0;
  const stop = reduce.subscribe(() => heard++);
  reduce.choose("off");
  assertEquals(heard, 0, "Off while the system asks for nothing changes nothing");
  reduce.choose("on");
  assertEquals(heard, 1);
  query.change(true);
  assertEquals(heard, 1, "the setting wins over the system");
  stop();
  reduce.choose("off");
  assertEquals(heard, 1, "a listener that stopped hears nothing");
});

Deno.test("motion policy: with no system and no page, motion is full and nothing breaks", () => {
  const reduce = new MotionPolicy({ query: null, root: null });
  assert(!reduce.reduced());
  reduce.choose("on");
  assert(reduce.reduced());
});

Deno.test("motion policy: hostile: a setting that is not system, on or off is refused", async () => {
  const { policy: reduce } = policy(false);
  await expectPrototypeUntouched(() => {
    for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "On", " on", "true", "reduce"]) {
      assertThrows(() => reduce.choose(value), Error, "system, on or off");
    }
  });
  assertEquals(reduce.choice(), "system", "a refused setting leaves the last one");
});

Deno.test("animateSurface: runs the named motion from the tokens, from its origin", async () => {
  const surface = new FakeSurface();
  const { policy: reduce } = policy(false);
  const done = animateSurface(surface, "menu.enter", { origin: "top left", policy: reduce });
  const [run] = surface.runs;
  assertEquals(run?.options.duration, DURATION["duration-slow"]);
  assertEquals(run?.options.easing, EASING["ease-out-expo"]);
  assertEquals(run?.keyframes.at(-1), { opacity: 1, transform: "none" });
  assertEquals(surface.style.transformOrigin, "top left");
  run?.motion.finish();
  assertEquals(await done, undefined);
});

Deno.test("animateSurface: an exit interrupting an enter starts from where the enter is", async () => {
  const surface = new FakeSurface();
  const { policy: reduce } = policy(false);
  const entering = animateSurface(surface, "menu.enter", { policy: reduce });
  const leaving = animateSurface(surface, "menu.exit", { policy: reduce });
  const [enter, exit] = surface.runs;
  assert(enter?.motion.committed, "the enter's state is committed to the element");
  assertEquals(enter?.motion.playState, "idle", "and the enter is canceled");
  assertEquals(await entering, undefined, "an interrupted motion resolves, it does not fail");
  // The exit has only its end frame, so it runs from what is drawn, not from its own start.
  assertEquals(exit?.keyframes.length, 1);
  assertEquals(exit?.keyframes[0]?.["opacity"], 0);
  assertEquals(exit?.options.duration, DURATION["duration-swap"]);
  exit?.motion.finish();
  await leaving;
  // Opening again after the exit finished starts the enter from its own start frame.
  void animateSurface(surface, "menu.enter", { policy: reduce });
  assertEquals(surface.runs[2]?.keyframes.length, 2);
});

Deno.test("animateSurface: reduced, an enter fades, an exit and an indicator happen at once", async () => {
  const surface = new FakeSurface();
  const { policy: reduce } = policy(true);
  void animateSurface(surface, "dialog.enter", { policy: reduce });
  assertEquals(surface.runs[0]?.keyframes, [{ opacity: 0 }, { opacity: 1 }]);
  assertEquals(surface.runs[0]?.options.duration, DURATION["duration-fast"]);
  await animateSurface(surface, "dialog.exit", { policy: reduce });
  await animateSurface(surface, "indicator.move", {
    policy: reduce,
    from: { transform: "translateX(-40px)" },
  });
  assertEquals(surface.runs.length, 1, "neither the exit nor the move runs a motion");
});

Deno.test("animateSurface: switching the setting changes the next motion, with no reload", () => {
  const surface = new FakeSurface();
  const { policy: reduce } = policy(false);
  void animateSurface(surface, "toast.enter", { policy: reduce });
  reduce.choose("on");
  void animateSurface(surface, "toast.enter", { policy: reduce });
  assertEquals(surface.runs[0]?.options.duration, DURATION["duration-base"]);
  assertEquals(surface.runs[1]?.options.duration, DURATION["duration-fast"]);
});

Deno.test("animateSurface: a move needs its start, and only animates the compositor's properties", () => {
  const surface = new FakeSurface();
  const { policy: reduce } = policy(false);
  void animateSurface(surface, "row.move", { policy: reduce });
  assertEquals(surface.runs.length, 0, "a move with no start has nowhere to come from");
  void animateSurface(surface, "row.move", {
    policy: reduce,
    from: { transform: "translateY(36px)" },
  });
  assertEquals(surface.runs[0]?.keyframes[0], { transform: "translateY(36px)" });
  for (const kind of MOTION_KINDS) {
    for (const frame of [...motion(kind).keyframes, ...motion(kind).reduced.keyframes]) {
      const properties = Object.keys(frame).filter((name) =>
        !["opacity", "transform", "filter"].includes(name)
      );
      assertEquals(properties, [], kind);
    }
  }
});

Deno.test("motion: every kind is from the ladder, exits are shorter than enters and never scale", () => {
  const ladder = new Set<number>(Object.values(DURATION));
  const curves: readonly string[] = Object.values(EASING);
  for (const kind of MOTION_KINDS) {
    const specification = motion(kind);
    assert(ladder.has(specification.duration), `${kind} runs a ladder duration`);
    assert(curves.includes(specification.easing), `${kind} runs a ladder curve`);
    if (kind.endsWith(".exit") || kind === "row.remove") {
      assert(
        specification.duration < DURATION["duration-base"],
        `${kind} is shorter than every enter`,
      );
      assert(!specification.keyframes.some((frame) => frame.transform?.includes("scale")), kind);
      assertEquals(specification.reduced.duration, 0, `${kind} is gone at once when reduced`);
    }
  }
});

Deno.test("motion: hostile: a name that is no motion is refused, and inherited names are not motions", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, "menu.enter ", "MENU.ENTER", "", "menu"]) {
      assert(!isMotionKind(name), name);
      assertThrows(() => Reflect.apply(motion, undefined, [name]), Error, "no motion");
    }
  });
});

Deno.test("cascadeDelay: steps of duration-stagger up to the sixth, none when reduced", () => {
  const { policy: full } = policy(false);
  assertEquals(cascadeDelay(0, full), 0);
  assertEquals(cascadeDelay(1, full), DURATION["duration-stagger"]);
  assertEquals(cascadeDelay(6, full), 6 * DURATION["duration-stagger"]);
  assertEquals(
    cascadeDelay(7, full),
    6 * DURATION["duration-stagger"],
    "the seventh comes with the sixth",
  );
  assertEquals(cascadeDelay(Number.MAX_SAFE_INTEGER, full), 6 * DURATION["duration-stagger"]);
  // The last item enters by 560 ms, inside the philosophy's 600.
  assert(cascadeDelay(1000, full) + DURATION["duration-entrance"] <= 600);
  const { policy: still } = policy(true);
  assertEquals(cascadeDelay(5, still), 0);
  for (const index of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) {
    assertThrows(() => cascadeDelay(index, full), Error, "whole number", String(index));
  }
});

Deno.test("canvasMotion: the ladder's numbers, every motion zero and inertia off when reduced", () => {
  const { policy: reduce } = policy(false);
  const moving = canvasMotion(reduce);
  assertEquals(moving.glideMs, DURATION["duration-base"]);
  assertEquals(moving.fitMs, DURATION["duration-slow"]);
  assertEquals(moving.inertiaMs, DURATION["duration-inertia"]);
  reduce.choose("on");
  const still = canvasMotion(reduce);
  assert(still.reduced);
  assertEquals([still.glideMs, still.foldMs, still.fitMs, still.fadeMs, still.inertiaMs], [
    0,
    0,
    0,
    0,
    0,
  ]);
  assertEquals(still.settleMs, DURATION["duration-settle"], "a hold is a pause, and stays");
  assert(Object.isFrozen(still));
});

Deno.test("cubicBezier: the ladder's curves, held at their ends, refusing anything else", () => {
  const soft = cubicBezier(EASING["ease-out-soft"]);
  assertEquals(soft(0), 0);
  assertEquals(soft(1), 1);
  assert(soft(0.5) > 0.5, "an ease out is past halfway at half time");
  for (const edge of [-1, 2, Number.NaN, Number.NEGATIVE_INFINITY]) {
    assert([0, 1].includes(soft(edge)), String(edge));
  }
  // A straight line maps progress to itself.
  assertAlmostEquals(cubicBezier("cubic-bezier(0.25, 0.25, 0.75, 0.75)")(0.3), 0.3, 1e-4);
  for (
    const curve of [
      "ease-out",
      "cubic-bezier(1.2, 0, 0, 1)",
      "cubic-bezier(0.2, 0, 0)",
      "cubic-bezier(a, b, c, d)",
      "cubic-bezier(0.2, 0, 0, 1); x",
    ]
  ) {
    assertThrows(() => bezierPoints(curve), Error, "not a cubic-bezier", curve);
  }
});
