/**
 * @module
 * Tests of the pointer the launch recordings draw: its tip is where the mouse is, and it stays
 * there while a button is held, during a drag too. And where a control to press is, also when it is
 * drawn again while looked at.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { IOError } from "@notorious/validation/errors";
import type { MediaLocator } from "../playwrightLoader.ts";
import { CURSOR_SCRIPT, middleOf } from "../shotKit.ts";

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
