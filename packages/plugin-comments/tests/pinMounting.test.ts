/**
 * @module
 * The staging of a board's pins (#2983, ADR-0550) through a small hook runner with its own frame
 * clock: the first pins at once and more each frame, the frame canceled when the layer goes, a
 * double mount, a board switched to, comments leaving, and the open thread that was beyond the
 * pins mounted keeping one place in the list while the rest are mounted around it.
 *
 * The runner fills React's private hook dispatcher (`__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE`)
 * so the hook runs with no page; it holds only for this React and is replaced by a real renderer
 * test if React changes it.
 */
import { assert, assertEquals } from "@std/assert";
import * as React from "react";
import type { CommentThread } from "@notorious/protocol";
import { FIRST_PINS, mountedPins, PINS_PER_FRAME, usePinsMounted } from "../src/pinMounting.ts";

/**
 * React's private place for the hooks a render is given, which a runner with no page fills in.
 */
const INTERNALS = Reflect.get(
  React,
  "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
);

/**
 * A thread with an id and nothing else of note.
 */
function thread(id: string): CommentThread {
  const author = { kind: "person", name: "Ana" } as const;
  return {
    id,
    anchor: { type: "board", x: 0, y: 0 },
    createdBy: author,
    messages: [{ id: "m", author, text: id, createdAt: 1, mentions: [] }],
  };
}

/**
 * `count` threads named t0, t1 and so on.
 */
function threads(count: number): CommentThread[] {
  return Array.from({ length: count }, (_, at) => thread(`t${at}`));
}

/**
 * A component run by hand: state, refs and effects kept between renders, effects run after each
 * render with the last one's cleanup first, and a frame clock whose frames run when told to.
 */
class Runner<Props, Result> {
  readonly #body: (props: Props) => Result;
  #slots: unknown[] = [];
  #effects: {
    deps: unknown[] | undefined;
    run: () => (() => void) | void;
    cleanup: (() => void) | void;
  }[] = [];
  #pending: (() => void)[] = [];
  #frames = new Map<number, () => void>();
  #next = 1;
  #flushing = false;
  #dirty = false;
  #props: Props;
  result: Result;
  renders = 0;
  live = true;

  constructor(body: (props: Props) => Result, props: Props) {
    this.#body = body;
    this.#props = props;
    this.result = this.#render();
  }

  /**
   * Frames asked for and not yet run or canceled.
   */
  get waiting(): number {
    return this.#frames.size;
  }

  #render(): Result {
    // Hooks are given by their order: a slot for each state or ref, a number for each effect.
    let slot = 0, effect = 0;
    const slots = this.#slots, effects = this.#effects, pending = this.#pending;
    const dispatcher = {
      useState: (initial: unknown) => {
        const at = slot++;
        if (!(at in slots)) slots[at] = typeof initial === "function" ? initial() : initial;
        const set = (value: unknown) => {
          slots[at] = typeof value === "function" ? value(slots[at]) : value;
          if (!this.live) return;
          if (this.#flushing) this.#dirty = true;
          else this.update();
        };
        return [slots[at], set];
      },
      useRef: (initial: unknown) => {
        const at = slot++;
        if (!(at in slots)) slots[at] = { current: initial };
        return slots[at];
      },
      // An effect runs after the render when its dependencies changed, the last one cleaned up first.
      useEffect: (run: () => (() => void) | void, deps?: unknown[]) => {
        const at = effect++;
        const before = effects[at];
        const same = before !== undefined && deps !== undefined && before.deps !== undefined &&
          deps.every((dep, index) => Object.is(dep, before.deps?.[index]));
        if (same) return;
        pending.push(() => {
          if (before !== undefined && typeof before.cleanup === "function") before.cleanup();
          effects[at] = { deps, run, cleanup: run() };
        });
      },
    };
    // The hooks the body calls are the ones above for as long as it runs.
    Reflect.set(INTERNALS, "H", dispatcher);
    try {
      return this.#body(this.#props);
    } finally {
      Reflect.set(INTERNALS, "H", null);
    }
  }

  /**
   * Renders again with the same props, or with new ones, and runs the effects that changed.
   */
  update(props: Props = this.#props): void {
    this.#props = props;
    this.result = this.#render();
    this.renders++;
    this.mount();
  }

  /**
   * Runs the effects a render left to run; a state set meanwhile draws again after them, as React
   * does, never in the middle of them.
   */
  mount(): void {
    const run = this.#pending.splice(0);
    this.#flushing = true;
    for (const effect of run) effect();
    this.#flushing = false;
    if (this.#dirty) {
      this.#dirty = false;
      this.update();
    }
  }

  /**
   * Runs the frame that was asked for first.
   */
  frame(): void {
    const first = this.#frames.entries().next().value;
    if (first === undefined) return;
    this.#frames.delete(first[0]);
    first[1]();
  }

  /**
   * Gives the frame clock to the code under test while `inside` runs.
   */
  withClock<Value>(inside: () => Value): Value {
    const request = globalThis.requestAnimationFrame, cancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (run: FrameRequestCallback) => {
      const id = this.#next++;
      this.#frames.set(id, () => run(0));
      return id;
    };
    globalThis.cancelAnimationFrame = (id: number) => void this.#frames.delete(id);
    try {
      return inside();
    } finally {
      globalThis.requestAnimationFrame = request;
      globalThis.cancelAnimationFrame = cancel;
    }
  }

  /**
   * What strict mode does after a mount: every effect is cleaned up and run again.
   */
  remount(): void {
    for (const effect of this.#effects) if (typeof effect.cleanup === "function") effect.cleanup();
    for (const effect of this.#effects) effect.cleanup = effect.run();
  }

  /**
   * Unmounts: every effect's cleanup runs and later frames change nothing.
   */
  unmount(): void {
    this.live = false;
    for (const effect of this.#effects) if (typeof effect?.cleanup === "function") effect.cleanup();
  }
}

/**
 * What the staging hook is given.
 */
interface Props {
  readonly threads: readonly CommentThread[];
  readonly open: string | null;
  readonly scope: object;
}

/**
 * A runner of the staging hook, started with its effects run.
 */
function start(props: Props): Runner<Props, readonly CommentThread[]> {
  const runner = new Runner(
    (given: Props) => usePinsMounted(given.threads, given.open, given.scope),
    props,
  );
  runner.withClock(() => runner.mount());
  return runner;
}

/**
 * The ids of the pins mounted.
 */
function ids(runner: Runner<Props, readonly CommentThread[]>): string[] {
  return runner.result.map((one) => one.id);
}

Deno.test("pin staging: the first pins are mounted at once and more each frame until all are", () => {
  const all = threads(1_000);
  const runner = start({ threads: all, open: null, scope: {} });
  assertEquals(runner.result.length, FIRST_PINS);
  assertEquals(runner.waiting, 1);
  runner.withClock(() => runner.frame());
  assertEquals(runner.result.length, FIRST_PINS + PINS_PER_FRAME);
  let frames = 1;
  while (runner.waiting > 0 && frames < 100) {
    runner.withClock(() => runner.frame());
    frames++;
  }
  assertEquals(runner.result.length, 1_000);
  assert(runner.result === all, "a whole board is the very list");
  assertEquals(runner.waiting, 0);
});

Deno.test("pin staging: a board of the first pins or fewer asks for no frame", () => {
  const runner = start({ threads: threads(FIRST_PINS), open: null, scope: {} });
  assertEquals(runner.result.length, FIRST_PINS);
  assertEquals(runner.waiting, 0);
});

Deno.test("pin staging: a layer that goes mid stage cancels its frame and changes nothing after", () => {
  const runner = start({ threads: threads(2_000), open: null, scope: {} });
  assertEquals(runner.waiting, 1);
  runner.withClock(() => runner.unmount());
  assertEquals(runner.waiting, 0);
  const renders = runner.renders;
  runner.withClock(() => runner.frame());
  assertEquals(runner.renders, renders);
});

Deno.test("pin staging: a double mount (strict mode) leaves one frame asked for, not two", () => {
  const runner = start({ threads: threads(2_000), open: null, scope: {} });
  runner.withClock(() => runner.remount());
  assertEquals(runner.waiting, 1, "a frame is canceled when its effect is cleaned up");
  runner.withClock(() => runner.frame());
  assertEquals(runner.result.length, FIRST_PINS + PINS_PER_FRAME);
});

Deno.test("pin staging: a board switched to starts from the first pins, not where the last one ended", () => {
  const first = {};
  const runner = start({ threads: threads(1_000), open: null, scope: first });
  while (runner.waiting > 0) runner.withClock(() => runner.frame());
  assertEquals(runner.result.length, 1_000);
  runner.withClock(() => runner.update({ threads: threads(900), open: null, scope: {} }));
  assertEquals(runner.result.length, FIRST_PINS, "the new board is not drawn whole in one render");
  while (runner.waiting > 0) runner.withClock(() => runner.frame());
  assertEquals(runner.result.length, 900);
});

Deno.test("pin staging: comments leaving and coming back start again from the first pins", () => {
  const scope = {};
  const runner = start({ threads: threads(1_000), open: null, scope });
  while (runner.waiting > 0) runner.withClock(() => runner.frame());
  runner.withClock(() => runner.update({ threads: [], open: null, scope }));
  assertEquals(runner.result.length, 0);
  runner.withClock(() => runner.update({ threads: threads(1_000), open: null, scope }));
  assertEquals(runner.result.length, FIRST_PINS);
});

Deno.test("pin staging: a pin that appears or leaves while staging is counted in the next frame", () => {
  const scope = {};
  const runner = start({ threads: threads(1_000), open: null, scope });
  runner.withClock(() => runner.update({ threads: threads(1_001), open: null, scope }));
  runner.withClock(() => runner.frame());
  assertEquals(runner.result.length, FIRST_PINS + PINS_PER_FRAME);
  runner.withClock(() => runner.update({ threads: threads(300), open: null, scope }));
  while (runner.waiting > 0) runner.withClock(() => runner.frame());
  assertEquals(runner.result.length, 300);
});

Deno.test("pin staging: the open thread beyond the pins mounted keeps one place while the rest are mounted", () => {
  const all = threads(1_000);
  const scope = {};
  const runner = start({ threads: all, open: null, scope });
  runner.withClock(() => runner.update({ threads: all, open: "t900", scope }));
  assertEquals(ids(runner).at(-1), "t900");
  assertEquals(runner.result.length, FIRST_PINS + 1);
  const places: number[] = [];
  while (runner.waiting > 0) {
    runner.withClock(() => runner.frame());
    places.push(ids(runner).indexOf("t900"));
    // Only the pins before it grow in number, and it is always the last child.
    assertEquals(ids(runner).at(-1), "t900");
    assertEquals(ids(runner).filter((id) => id === "t900").length, 1);
  }
  assertEquals(runner.result.length, 1_000);
  assert(places.length > 0, "frames were read");
  // Its index only ever grows with the pins before it, and it is never among them twice.
  assert(places.every((place, at) => place >= (places[at - 1] ?? 0)));
  assertEquals(ids(runner).at(-1), "t900", "even whole, it has not moved");
  // Closed, it goes back to its own place in the order.
  runner.withClock(() => runner.update({ threads: all, open: null, scope }));
  assertEquals(ids(runner).indexOf("t900"), 900);
});

Deno.test("pin staging: an open thread within the first pins is never given a slot", () => {
  const all = threads(1_000);
  const scope = {};
  const runner = start({ threads: all, open: null, scope });
  runner.withClock(() => runner.update({ threads: all, open: "t5", scope }));
  assertEquals(ids(runner).indexOf("t5"), 5);
  while (runner.waiting > 0) runner.withClock(() => runner.frame());
  assertEquals(ids(runner).indexOf("t5"), 5, "still in its own place once whole");
});

Deno.test("pin staging: a reset that lowers the count below the open thread never gives it a slot", () => {
  const scope = {};
  const runner = start({ threads: threads(1_000), open: null, scope });
  runner.withClock(() => runner.frame());
  // Opened within the 350 mounted pins, so it has no slot.
  runner.withClock(() => runner.update({ threads: threads(1_000), open: "t300", scope }));
  assertEquals(ids(runner).indexOf("t300"), 300);
  // The comments are reset (a new scope) and the count falls to 200, below its place.
  runner.withClock(() => runner.update({ threads: threads(1_000), open: "t300", scope: {} }));
  while (runner.waiting > 0) {
    runner.withClock(() => runner.frame());
    assert(ids(runner).at(-1) !== "t300" || ids(runner).length === 1_000);
  }
  assertEquals(ids(runner).indexOf("t300"), 300, "it stays in its own place");
});

Deno.test("pin staging: mounted pins of a slot that is not a thread are the first pins alone", () => {
  const all = threads(1_000);
  assertEquals(mountedPins(all, 200, "nothing").length, 200);
  assertEquals(mountedPins(all, 200, null).length, 200);
  assert(mountedPins(all, 1_000, null) === all);
  assertEquals(mountedPins([], 0, "t1"), []);
});
