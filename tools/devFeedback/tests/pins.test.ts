import { assert, assertEquals } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { ElementFinder, PIN, pinInside, pinLeft } from "../overlay/pins.ts";
import type { FeedbackView } from "../schema.ts";
import { capture } from "./fixtures.ts";

/**
 * A comment on `selector` with the element tag `tag`.
 */
function viewOf(id: string, selector: string, tag: string): FeedbackView {
  const made = capture("A comment", selector);
  return {
    id,
    number: 1,
    status: "open",
    generation: 0,
    receivedAt: "2026-12-06T10:00:00.000Z",
    kind: "comment",
    text: "A comment",
    capture: { ...made, element: { ...made.element, selector, tag } },
    history: [],
    eventCount: 0,
  };
}

/**
 * A page where every query the browser would refuse throws the way it does.
 */
function refusingPage() {
  const refuse = (): never => {
    throw new DOMException("not a selector", "SyntaxError");
  };
  return { querySelector: refuse, querySelectorAll: refuse };
}

Deno.test("pins: a selector or tag the browser refuses is reported once, with lengths only, and finds nothing", () => {
  const reported: unknown[] = [];
  const finder = new ElementFinder(refusingPage(), (error) => reported.push(error));
  const hostile = viewOf("fb-000001-abcdef", "a[<script>alert(1)</script>", "a[");
  // Twenty scroll passes, then a page change and twenty more.
  for (let pass = 0; pass < 20; pass++) assertEquals(finder.find(hostile), null);
  finder.invalidate();
  for (let pass = 0; pass < 20; pass++) assertEquals(finder.find(hostile), null);
  // One report for the selector and one for the tag, never one for each pass.
  assertEquals(reported.length, 2);
  for (const error of reported) {
    assert(error instanceof ArgumentError);
    const text = JSON.stringify([error.message, error.context]);
    assert(!text.includes("script"), "the stored text is not in the report");
    assert(!text.includes("a["), "the stored text is not in the report");
  }
  // Another comment with the same bad values is reported for itself, once.
  finder.find(viewOf("fb-000002-abcdef", "a[", "a("));
  finder.find(viewOf("fb-000002-abcdef", "a[", "a("));
  assertEquals(reported.length, 4);
});

Deno.test("pins: a failure that is not the browser refusing a selector is not swallowed", () => {
  const broken = {
    querySelector: (): never => {
      throw new RangeError("boom");
    },
    querySelectorAll: (): never => {
      throw new RangeError("boom");
    },
  };
  const finder = new ElementFinder(broken, () => {});
  let thrown = false;
  try {
    finder.find(viewOf("fb-000001-abcdef", "div", "div"));
  } catch (error) {
    thrown = error instanceof RangeError;
  }
  assert(thrown);
});

Deno.test("pins: a crowd on one element keeps its pins a full step apart, at the start, middle and end of the window", () => {
  for (const elementX of [0, 300, 790, -50, Number.MAX_SAFE_INTEGER]) {
    const lefts = [0, 1, 2].map((slot) => pinLeft(elementX, slot, 800));
    for (const [index, left] of lefts.entries()) {
      for (const other of lefts.slice(index + 1)) {
        assert(Math.abs(left - other) >= PIN.size, `${elementX}: ${lefts.join()}`);
      }
    }
    assert(lefts.every((left) => left >= PIN.before + PIN.edge), `${elementX} stays in view`);
  }
  // A window narrower than a pin cannot throw or return nothing.
  assert(Number.isFinite(pinLeft(10, 2, 5)));
});

Deno.test("pins: with no room above, the pin sits inside the element's box at its top end corner, and stays whole in the window", () => {
  const window = { width: 800, height: 600 };
  const element = { x: 40, y: 100, width: 200, height: 40 };
  const pin = pinInside(element, 0, window);
  assertEquals(pin.x, 40 + 200 - PIN.size - PIN.edge);
  assertEquals(pin.y, 100 + PIN.edge);
  assert(pin.x >= element.x && pin.x + pin.width <= element.x + element.width);
  assert(pin.y >= element.y && pin.y + pin.height <= element.y + element.height);
  // A second pin lies a step toward the start; hostile boxes never give a pin outside the window.
  assertEquals(pinInside(element, 1, window).x, pin.x - PIN.step);
  for (
    const box of [{ x: -500, y: -500, width: 10, height: 10 }, {
      x: 5000,
      y: 9000,
      width: 1,
      height: 1,
    }]
  ) {
    const inside = pinInside(box, 2, window);
    assert(inside.x >= 0 && inside.y >= 0, JSON.stringify(inside));
    assert(inside.x + inside.width <= window.width && inside.y + inside.height <= window.height);
  }
});
