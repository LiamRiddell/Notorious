import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  COUNT_PINS,
  GROUPED_LEAST,
  leastDrawn,
  pinCount,
  pinsDrawn,
  pinsExpectedOn,
  pinsLeast,
  pinsSettledScript,
  RESET_PINS_SETTLED,
  UNGROUPED_PINS,
} from "../scripts/pinsDrawn.ts";
import { DENSE_PINS } from "../../packages/plugin-comments/src/pinPlacement.ts";

Deno.test("pins drawn: a full layer passes, an empty one is refused, and so is a missing count", () => {
  assert(pinsDrawn({ held: 10_000, drawn: 10_000 }, 10_000));
  assert(pinsDrawn({ held: 10_000, drawn: GROUPED_LEAST }, 10_000));
  assert(!pinsDrawn({ held: 10_000, drawn: GROUPED_LEAST - 1 }, 10_000));
  assert(!pinsDrawn({ held: 10_000, drawn: 0 }, 10_000));
  assert(!pinsDrawn(null, 10_000));
});

Deno.test("pins drawn: every pin must be on the page, and a board of fewer pins must draw them all", () => {
  assert(!pinsDrawn({ held: 9_999, drawn: 9_999 }, 10_000));
  assert(!pinsDrawn({ held: 0, drawn: 0 }, 10_000));
  assert(pinsDrawn({ held: 50, drawn: 50 }, 50));
  assert(!pinsDrawn({ held: 50, drawn: 49 }, 50), "an ungrouped board draws every pin");
  assert(pinsDrawn({ held: 10, drawn: 10 }, 10));
  assert(!pinsDrawn({ held: 10, drawn: 9 }, 10));
  assert(pinsDrawn({ held: 1_000, drawn: GROUPED_LEAST }, 1_000));
});

Deno.test("pins drawn: an expectation that is not a whole number above zero refuses everything", () => {
  const full = { held: 10, drawn: 10 };
  for (const expected of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert(!pinsDrawn(full, expected), String(expected));
  }
});

Deno.test("pins drawn: a count is two whole numbers of zero or more, and anything else is no count", () => {
  assertEquals(pinCount({ held: 3, drawn: 2 }), { held: 3, drawn: 2 });
  assertEquals(pinCount({ held: 0, drawn: 0 }), { held: 0, drawn: 0 });
  const hostile: unknown[] = [
    null,
    undefined,
    7,
    "pins",
    [],
    {},
    { held: 1 },
    { drawn: 1 },
    { held: "3", drawn: 2 },
    { held: -1, drawn: 0 },
    { held: 1.5, drawn: 1 },
    ...NUMERIC_EDGES.filter((value) => !Number.isInteger(value) || value < 0).map((value) => ({
      held: value,
      drawn: 0,
    })),
    ...PROTOTYPE_WORDS.map((word) => ({ held: word, drawn: word })),
  ];
  for (const value of hostile) assertEquals(pinCount(value), null);
});

Deno.test("pins drawn: the worst of two counts is the reading, and a missing one makes it missing", () => {
  assertEquals(leastDrawn({ held: 10, drawn: 8 }, { held: 10, drawn: 3 }), { held: 10, drawn: 3 });
  assertEquals(leastDrawn({ held: 9, drawn: 8 }, { held: 10, drawn: 9 }), { held: 9, drawn: 8 });
  assertEquals(leastDrawn(null, { held: 1, drawn: 1 }), null);
  assertEquals(leastDrawn({ held: 1, drawn: 1 }, null), null);
});

Deno.test("pins drawn: the page counts the pins held and the ones not hidden", () => {
  assert(COUNT_PINS.includes('"[data-comment-pin]"'));
  assert(COUNT_PINS.includes('"[data-comment-pin]:not([hidden])"'));
});

Deno.test("pins drawn: a grouped layer passes at the counts it draws at the fit (56 of 10,000, 80 of 1,000)", () => {
  assert(pinsDrawn({ held: 10_000, drawn: 56 }, 10_000));
  assert(pinsDrawn({ held: 1_000, drawn: 80 }, 1_000));
  assert(!pinsDrawn({ held: 10_000, drawn: 39 }, 10_000));
  assert(!pinsDrawn({ held: 1_000, drawn: 39 }, 1_000));
});

Deno.test("pins drawn: a board the layer does not group must draw all of its pins, and the floor does not loosen it", () => {
  // The 100 pin board is under what the layer draws one by one, so 99 or 20 of 100 is a layer that is
  // not drawing every pin, though 20 or 40 is enough for a board that is grouped.
  assert(pinsDrawn({ held: 100, drawn: 100 }, 100));
  assert(!pinsDrawn({ held: 100, drawn: 99 }, 100));
  assert(!pinsDrawn({ held: 100, drawn: GROUPED_LEAST }, 100));
  assert(pinsDrawn({ held: 150, drawn: 150 }, 150));
  assert(!pinsDrawn({ held: 150, drawn: 149 }, 150));
  assertEquals(pinsLeast(151), GROUPED_LEAST);
  assertEquals(pinsLeast(20), 20);
  assertEquals(pinsLeast(10_000), GROUPED_LEAST);
});

Deno.test("pins drawn: the count the probe treats as ungrouped is the one the layer groups at", () => {
  assertEquals(UNGROUPED_PINS, DENSE_PINS);
});

/**
 * Runs the settled script once against a page that holds `held` pins, with `page` as its place for
 * what it keeps between polls.
 */
function poll(script: string, held: number, page: Record<string, unknown>): unknown {
  const document = { querySelectorAll: () => ({ length: held }) };
  return new Function("document", "globalThis", `return ${script}`)(document, page);
}

Deno.test("pins drawn: the settled script waits for the expected pins and 20 frames of the same count", () => {
  const page: Record<string, unknown> = {};
  const script = pinsSettledScript(100);
  for (let frame = 0; frame < 40; frame++) assertEquals(poll(script, 0, page), false);
  for (let frame = 0; frame < 20; frame++) assertEquals(poll(script, 100, page), false);
  assertEquals(poll(script, 100, page), true);
  assertEquals(poll(script, 99, page), false, "a count that moved is not settled");
});

Deno.test("pins drawn: a board with no pins settles after 20 frames, and a stale count settles nothing after a reset", () => {
  const page: Record<string, unknown> = {};
  const none = pinsSettledScript(0);
  for (let frame = 0; frame < 20; frame++) assertEquals(poll(none, 0, page), false);
  assertEquals(poll(none, 0, page), true);
  // The next story's wait starts from nothing, so it does not settle at once on that count.
  new Function("globalThis", RESET_PINS_SETTLED)(page);
  assertEquals(poll(pinsSettledScript(50), 50, page), false);
});

Deno.test("pins drawn: an expected count that is not a count is read as none", () => {
  for (const odd of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
    const page: Record<string, unknown> = {};
    for (let frame = 0; frame < 21; frame++) poll(pinsSettledScript(odd), 0, page);
    assertEquals(poll(pinsSettledScript(odd), 0, page), true);
  }
});

/**
 * A page whose script answers the JSON `answer`, and keeps the script it was asked.
 */
function pageAnswering(answer: string, asked: string[] = []) {
  return {
    evaluate: <Result>(script: string): Promise<Result> => {
      asked.push(script);
      return Promise.resolve(JSON.parse(answer));
    },
  };
}

Deno.test("pins expected: one for every block of the board of comments, one for every note of the alpha board, none elsewhere", async () => {
  const asked: string[] = [];
  const page = pageAnswering("833", asked);
  assertEquals(await pinsExpectedOn(page, "canvas-board--largest-comment-board", 10_000), 10_000);
  assertEquals(asked.length, 0, "the board of comments asks the page nothing");
  assertEquals(await pinsExpectedOn(page, "canvas-board--largest-alpha-board", 10_000), 833);
  assertEquals(await pinsExpectedOn(page, "canvas-board--largest-text-board", 10_000), 0);
  assertEquals(asked.length, 1);
});

Deno.test("pins expected: an answer that is not a count of zero or more reads as none", async () => {
  for (const answer of ["-1", "1.5", "null", '"many"', "{}", "[]"]) {
    assertEquals(
      await pinsExpectedOn(pageAnswering(answer), "canvas-board--largest-alpha-board", 10_000),
      0,
      answer,
    );
  }
});
