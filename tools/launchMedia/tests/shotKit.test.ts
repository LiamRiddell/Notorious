/**
 * @module
 * Tests of the pointer the launch recordings draw: its tip is where the mouse is, and it stays
 * there while a button is held, during a drag too. And where a control to press is, also when it is
 * drawn again while looked at, when it is still sliding in, and when it jumps after it stood still.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import type { MediaLocator } from "../playwrightLoader.ts";
import { CURSOR_SCRIPT, glideTo, middleOf, type PointedPage, restingMiddleOf } from "../shotKit.ts";

/**
 * An element of the small page the script runs in: the styles set on it and the one child its
 * markup makes.
 */
class FakeElement {
  id = "";
  innerHTML = "";
  readonly style: Record<string, string> = {};
  #child: FakeElement | null = null;

  get firstElementChild(): FakeElement {
    this.#child ??= new FakeElement();
    return this.#child;
  }
}

/**
 * Where a mouse event happened.
 */
interface At {
  readonly clientX: number;
  readonly clientY: number;
}

/**
 * Runs the script in a page of its own and answers the pointer it drew and a way to send the
 * page's mouse events.
 */
function drawnPointer(): { pointer: FakeElement; send: (kind: string, at?: At) => void } {
  const drawn: FakeElement[] = [];
  const listeners = new Map<string, (event: At) => void>();
  const scope = {
    document: {
      readyState: "complete",
      getElementById: () => null,
      createElement: () => new FakeElement(),
      body: { appendChild: (element: FakeElement) => drawn.push(element) },
    },
    addEventListener: (kind: string, listener: (event: At) => void) =>
      listeners.set(kind, listener),
  };
  new Function(...Object.keys(scope), CURSOR_SCRIPT)(...Object.values(scope));
  const pointer = drawn[0];
  assert(pointer !== undefined);
  return { pointer, send: (kind, at = { clientX: 0, clientY: 0 }) => listeners.get(kind)?.(at) };
}

Deno.test("CURSOR_SCRIPT: a press shrinks the picture and leaves the pointer where the mouse is", () => {
  const { pointer, send } = drawnPointer();
  const picture = pointer.firstElementChild;
  send("mousemove", { clientX: 957, clientY: 590 });
  send("mousedown");
  assertEquals(pointer.style["transform"], "translate(957px,590px)");
  assertEquals(pointer.style["scale"], undefined);
  assertEquals(picture.style["scale"], "0.85");
  // A drag moves the pointer while the button is held.
  send("mousemove", { clientX: 1200, clientY: 300 });
  assertEquals(pointer.style["transform"], "translate(1200px,300px)");
  assertEquals(pointer.style["scale"], undefined);
  send("mouseup");
  assertEquals(pointer.style["transform"], "translate(1200px,300px)");
  assertEquals(picture.style["scale"], "1");
});

Deno.test("CURSOR_SCRIPT: the arrow's tip is on the mouse and is the point a press shrinks to", () => {
  const { pointer } = drawnPointer();
  // The arrow starts at its tip, so the picture is moved back by the tip's own place in it.
  const tip = /<path d="M(\d+) (\d+) /.exec(pointer.innerHTML);
  const [x, y] = [tip?.[1], tip?.[2]];
  assert(x !== undefined && y !== undefined);
  assert(pointer.style["cssText"]?.includes(`left:-${x}px;top:-${y}px;`));
  assert(pointer.firstElementChild.style["cssText"]?.includes(`transform-origin:${x}px ${y}px`));
});

/**
 * A control with no place on the page for its first `without` looks, as one that is drawn again has.
 */
function control(without: number): MediaLocator {
  let looks = 0;
  const self: MediaLocator = {
    boundingBox: () =>
      Promise.resolve(looks++ < without ? null : { x: 10, y: 20, width: 40, height: 8 }),
    click: () => Promise.resolve(),
    waitFor: () => Promise.resolve(),
    first: () => self,
    or: () => self,
    count: () => Promise.resolve(1),
  };
  return self;
}

Deno.test("pointing: the middle of a control", async () => {
  assertEquals(await middleOf(control(0)), { x: 30, y: 24 });
});

Deno.test("pointing: a control that is drawn again is looked for again", async () => {
  assertEquals(await middleOf(control(3)), { x: 30, y: 24 });
});

Deno.test("pointing: a control that never has a place fails by saying so", async () => {
  await assertRejects(
    () => middleOf(control(Infinity), 120),
    IOError,
    "the control to press has no place on the page",
  );
});

/**
 * A page that counts its frames and keeps where the pointer went, and a control on it that is at
 * `leftAt` of the frames drawn and of the moves made so far, or gone where that is null.
 */
function moving(leftAt: (frames: number, moves: number) => number | null): {
  page: PointedPage;
  target: MediaLocator;
  went: number[];
} {
  let frames = 0;
  const went: number[] = [];
  const left = () => leftAt(frames, went.length);
  const target: MediaLocator = {
    boundingBox: () => {
      const x = left();
      return Promise.resolve(x === null ? null : { x, y: 0, width: 20, height: 10 });
    },
    click: () => Promise.resolve(),
    waitFor: () => Promise.resolve(),
    first: () => target,
    or: () => target,
    count: () => Promise.resolve(left() === null ? 0 : 1),
  };
  const page: PointedPage = {
    evaluate: async <Result>(script: string): Promise<Result> => {
      frames += 2;
      return await new Function("setTimeout", "requestAnimationFrame", `return ${script}`)(
        () => {},
        (next: () => void) => next(),
      );
    },
    mouse: {
      move: (x) => {
        went.push(x);
        return Promise.resolve();
      },
    },
  };
  return { page, target, went };
}

Deno.test("pointing: a panel that slides in is pointed at where it comes to rest (#4536)", async () => {
  // It comes from 400 to the right, off a page 1440 wide, and rests at 1222.
  const { page, target, went } = moving((frames) => 1222 + Math.max(0, 400 - frames * 50));
  await glideTo(page, target);
  assertEquals(went, [1232]);
});

Deno.test("pointing: a control that stands still costs two looks and one move", async () => {
  const { page, target, went } = moving(() => 90);
  assertEquals(await restingMiddleOf(page, target), { x: 100, y: 5 });
  await glideTo(page, target);
  assertEquals(went, [100]);
});

Deno.test("pointing: a control that stood still and then jumps is not followed", async () => {
  const { page, target, went } = moving((_, moves) => (moves === 0 ? 90 : 290));
  await glideTo(page, target);
  assertEquals(went, [100]);
});

Deno.test("pointing: a control that never stands still is taken where it was last seen", async () => {
  const { page, target } = moving((frames) => frames * 10);
  const { x } = await restingMiddleOf(page, target, 40);
  assert(x > 10 && x < Infinity, String(x));
});

Deno.test("pointing: a control that goes away while it is watched is not looked for again", async () => {
  const { page, target } = moving((frames) => (frames < 2 ? 90 : null));
  assertEquals(await restingMiddleOf(page, target), { x: 100, y: 5 });
});

Deno.test("pointing: a control that goes between being counted and being measured holds nobody up", async () => {
  const { page, target } = moving(() => 90);
  let measured = 0;
  // The browser goes on looking for one that is gone, here for as long as the test runs.
  const leaving: MediaLocator = {
    ...target,
    first: () => leaving,
    or: () => leaving,
    boundingBox: () => measured++ === 0 ? target.boundingBox() : new Promise(() => {}),
  };
  const started = performance.now();
  assertEquals(await restingMiddleOf(page, leaving), { x: 100, y: 5 });
  assert(performance.now() - started < 10_000);
});
