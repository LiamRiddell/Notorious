import { assert, assertEquals } from "@std/assert";
import {
  pickByWords,
  pinState,
  placePopover,
  POPOVER_GAP,
  POPOVER_MARGIN,
  sameWords,
} from "../overlay/placement.ts";

const VIEW = { width: 1000, height: 700 };
const SIZE = { width: 320, height: 300 };

Deno.test("placement: the popover sits at the end of the pin, else the start, else below or above", () => {
  const anchor = { x: 100, y: 100, width: 40, height: 20 };
  assertEquals(placePopover(anchor, SIZE, VIEW), {
    left: 100 + 40 + POPOVER_GAP,
    top: 100,
    side: "end",
  });
  const nearEnd = placePopover({ x: 900, y: 100, width: 40, height: 20 }, SIZE, VIEW);
  assertEquals(nearEnd.side, "start");
  const narrow = placePopover({ x: 50, y: 50, width: 40, height: 20 }, SIZE, {
    width: 360,
    height: 700,
  });
  assertEquals(narrow.side, "below");
  const bottom = placePopover({ x: 50, y: 600, width: 40, height: 20 }, SIZE, {
    width: 360,
    height: 700,
  });
  assertEquals(bottom.side, "above");
});

Deno.test("placement: the result never leaves the window, whatever the anchor or size", () => {
  const cases = [
    { x: -500, y: -500, width: 10, height: 10 },
    { x: 5000, y: 5000, width: 10, height: 10 },
    { x: 0, y: 0, width: 5000, height: 5000 },
    { x: Number.NaN, y: Infinity, width: -1, height: Number.NaN },
  ];
  for (const anchor of cases) {
    const placed = placePopover(anchor, SIZE, VIEW);
    assert(placed.left >= POPOVER_MARGIN, `${JSON.stringify(anchor)} left ${placed.left}`);
    assert(placed.top >= POPOVER_MARGIN, `${JSON.stringify(anchor)} top ${placed.top}`);
    assert(placed.left + SIZE.width <= VIEW.width - POPOVER_MARGIN, `right ${placed.left}`);
    assert(placed.top + SIZE.height <= VIEW.height - POPOVER_MARGIN, `bottom ${placed.top}`);
  }
  // A window smaller than the popover still gives finite numbers.
  const tiny = placePopover({ x: 0, y: 0, width: 1, height: 1 }, SIZE, { width: 100, height: 100 });
  assert(Number.isFinite(tiny.left) && Number.isFinite(tiny.top));
});

Deno.test("placement: a pin shows working, waiting, ready, closed or open", () => {
  assertEquals(pinState("claimed", false), "working");
  assertEquals(pinState("claimed", true), "waiting");
  assertEquals(pinState("fixed", false), "ready");
  assertEquals(pinState("dismissed", false), "closed");
  assertEquals(pinState("open", false), "open");
  assertEquals(pinState("reopened", true), "open");
});

Deno.test("placement: an element is found again by its words only when exactly one matches", () => {
  const candidates = [{ words: "Get started" }, { words: "Open a vault" }, {
    words: "  get   STARTED ",
  }];
  assertEquals(pickByWords(candidates.slice(0, 2), "get started"), candidates[0]);
  // Two with the same words: a guess would pin the comment to the wrong element.
  assertEquals(pickByWords(candidates, "Get started"), null);
  assertEquals(pickByWords(candidates, ""), null);
  assertEquals(pickByWords([], "x"), null);
  assert(!sameWords("", ""));
  assert(!sameWords("a", "b"));
  // Look-alike characters are different words, never folded together.
  assert(!sameWords("Get started", "Get stаrted"));
});

Deno.test("placement: words are compared at the length a capture keeps, on both sides", () => {
  const long = "word ".repeat(80);
  // A stored name cut at 200 characters still matches the element's full words.
  assert(sameWords(long, long.slice(0, 200)));
  assert(!sameWords(long, "other " + long));
});
