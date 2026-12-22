import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { DISPLAY_HZ, RENDERER } from "../scripts/probeFacts.ts";
import {
  NO_RATE,
  RATE_DRIFT_HZ,
  rateDrift,
  rateOf,
  type RateReading,
  rateReport,
  rateSteady,
  rendererOf,
  type SetupPage,
  withSetup,
} from "../scripts/refreshRate.ts";
import { InvalidOperationError } from "../../packages/validation/errors.ts";
import { STEADY_RATE } from "./steadyRate.ts";

/**
 * A steady reading with parts of it changed.
 */
function reading(change: Partial<RateReading>): RateReading {
  return { ...STEADY_RATE, ...change };
}

/**
 * A page that answers each script from a queue of answers made for it, and keeps the order the
 * scripts were asked in.
 */
function fakePage(answers: { hertz: unknown[]; renderer: unknown[] }) {
  const asked: string[] = [];
  const page: SetupPage = {
    evaluate(script: string): Promise<unknown> {
      asked.push(script === DISPLAY_HZ ? "hertz" : script === RENDERER ? "renderer" : "other");
      const queue = script === DISPLAY_HZ ? answers.hertz : answers.renderer;
      return Promise.resolve(queue.shift());
    },
  };
  return { page, asked };
}

Deno.test("refresh rate: a rate that held counts, a rate that drifted past 2 Hz does not", () => {
  assertEquals(RATE_DRIFT_HZ, 2);
  assert(rateSteady(STEADY_RATE));
  assert(rateSteady(reading({ endHz: 127 })), "exactly 2 Hz is within the guard");
  assert(rateSteady(reading({ endHz: 123 })));
  assert(!rateSteady(reading({ endHz: 128 })), "3 Hz up");
  assert(!rateSteady(reading({ endHz: 122 })), "3 Hz down");
  assert(!rateSteady(reading({ startHz: 132, endHz: 125 })), "the 125 and 132 Hz of question 45");
  assertEquals(rateDrift(reading({ endHz: 141 })), 16);
  assertEquals(rateDrift(reading({ startHz: 141, endHz: 125 })), 16);
});

Deno.test("refresh rate: a missing or unreadable rate or renderer is refused, never counted", () => {
  assert(!rateSteady(NO_RATE));
  assert(!rateSteady(reading({ startHz: null })));
  assert(!rateSteady(reading({ endHz: null })));
  assertEquals(rateDrift(NO_RATE), null);
  assertEquals(rateDrift(reading({ endHz: null })), null);
  assert(!rateSteady(reading({ startRenderer: null, endRenderer: null })));
  assert(!rateSteady(reading({ endRenderer: null })));
  assert(
    !rateSteady(reading({ endRenderer: "Microsoft Basic Render Driver" })),
    "a renderer that changed",
  );
  assert(!rateSteady(reading({ startHz: 0, endHz: 0 })), "a zero rate answers nothing");
  assert(!rateSteady(reading({ startHz: Number.NaN, endHz: Number.NaN })));
  assert(!rateSteady(reading({ startHz: Infinity, endHz: Infinity })));
  assert(!rateSteady(reading({ startHz: -125, endHz: -125 })));
});

Deno.test("refresh rate: hostile answers from the page are read as no answer", () => {
  for (const edge of NUMERIC_EDGES) {
    const rate = rateOf(edge);
    assert(rate === null || (Number.isFinite(rate) && rate > 0), String(edge));
  }
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(rateOf(word), null, word);
  }
  for (const answer of [null, undefined, {}, [], true, "125", 0, -1]) {
    assertEquals(rateOf(answer), null);
  }
  for (const answer of [null, undefined, {}, [], true, 125, 0]) {
    assertEquals(rendererOf(answer), null);
  }
  assertEquals(rendererOf(""), null);
  assertEquals(rendererOf("ANGLE (NVIDIA)"), "ANGLE (NVIDIA)");
  // A renderer named like a prototype property is still only a name.
  for (const word of PROTOTYPE_WORDS) {
    assert(rateSteady(reading({ startRenderer: word, endRenderer: word })), word);
  }
});

Deno.test("refresh rate: the setup is read before and after the reading, in that order", async () => {
  const { page, asked } = fakePage({ hertz: [125, 126], renderer: ["card", "card"] });
  const order: string[] = [];
  const taken = await withSetup(page, () => {
    order.push(`ran after ${asked.join(",")}`);
    return Promise.resolve("figure");
  });
  assertEquals(order, ["ran after renderer,hertz"]);
  assertEquals(taken.result, "figure");
  assertEquals(taken.rate, {
    startHz: 125,
    endHz: 126,
    startRenderer: "card",
    endRenderer: "card",
  });
  assertEquals(asked, ["renderer", "hertz", "renderer", "hertz"]);
  assert(rateSteady(taken.rate));
});

Deno.test("refresh rate: a page whose rate drifted or went silent during the reading is refused", async () => {
  const drifted = await withSetup(
    fakePage({ hertz: [125, 141], renderer: ["card", "card"] }).page,
    () => Promise.resolve(1),
  );
  assert(!rateSteady(drifted.rate));
  assertEquals(drifted.rate.startHz, 125);
  assertEquals(drifted.rate.endHz, 141);
  const silent = await withSetup(
    fakePage({ hertz: [125], renderer: ["card", "card"] }).page,
    () => Promise.resolve(1),
  );
  assertEquals(silent.rate.endHz, null);
  assert(!rateSteady(silent.rate));
  const changed = await withSetup(
    fakePage({ hertz: [125, 125], renderer: ["card", "SwiftShader"] }).page,
    () => Promise.resolve(1),
  );
  assert(!rateSteady(changed.rate));
});

Deno.test("refresh rate: a reading that fails leaves its error to the caller", async () => {
  const { page } = fakePage({ hertz: [125, 125], renderer: ["card", "card"] });
  let thrown: unknown = null;
  try {
    await withSetup(
      page,
      () => Promise.reject(new InvalidOperationError({ message: "gesture failed" })),
    );
  } catch (error) {
    thrown = error;
  }
  assert(thrown instanceof InvalidOperationError);
});

Deno.test("refresh rate: the report keeps both rates, the drift and the verdict beside the figure", () => {
  assertEquals(rateReport(STEADY_RATE), {
    startHz: 125,
    endHz: 125,
    driftHz: 0,
    startRenderer: STEADY_RATE.startRenderer,
    endRenderer: STEADY_RATE.endRenderer,
    steady: true,
  });
  const drifted = rateReport(reading({ endHz: 141 }));
  assertEquals(drifted.driftHz, 16);
  assertEquals(drifted.steady, false);
  assertEquals(rateReport(NO_RATE).steady, false);
  assertEquals(rateReport(NO_RATE).driftHz, null);
});
