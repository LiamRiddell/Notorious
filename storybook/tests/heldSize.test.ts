/// <reference lib="dom" />
import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { StoryCheckError } from "../harness/assertions.ts";
import {
  expectHeldReadings,
  expectHeldSize,
  HELD_SIZE_ZOOMS,
  heldSizeProblems,
  type SizeReading,
} from "../harness/heldSize.ts";

/**
 * A reading at a zoom, 32 by 32 with one layout unless said.
 */
function reading(zoom: number, overrides: Partial<SizeReading> = {}): SizeReading {
  return { zoom, width: 32, height: 32, layout: "flex, 2 children", ...overrides };
}

Deno.test("held size: a part that is the same size at every zoom passes", () => {
  assertEquals(heldSizeProblems("the header", HELD_SIZE_ZOOMS.map((zoom) => reading(zoom))), []);
  assertEquals(heldSizeProblems("the header", [reading(0.25), reading(1, { width: 32.9 })]), []);
});

Deno.test("held size: a part that scales with the zoom is named at each zoom that moved it", () => {
  const scaling = HELD_SIZE_ZOOMS.map((zoom) =>
    reading(zoom, { width: 32 * zoom, height: 32 * zoom })
  );
  const found = heldSizeProblems("the badge", scaling);
  assertEquals(found.length, 4);
  assertStringIncludes(found[0] ?? "", "the badge is 32 by 32 px at 100%");
  assertStringIncludes(found[0] ?? "", "at 25%");
});

Deno.test("held size: one pixel is allowed and more is not, on either side", () => {
  assertEquals(heldSizeProblems("p", [reading(1), reading(4, { height: 33 })]), []);
  assertEquals(heldSizeProblems("p", [reading(1), reading(4, { height: 33.1 })]).length, 1);
  assertEquals(heldSizeProblems("p", [reading(1), reading(4, { width: 30.9 })]).length, 1);
});

Deno.test("held size: a layout that differs at the swap is named even when the size holds", () => {
  const found = heldSizeProblems("the card", [
    reading(0.34, { layout: "block, 0 children" }),
    reading(0.36, { layout: "flex, 3 children" }),
  ]);
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "differently at 34%");
  assertEquals(heldSizeProblems("the card", [reading(0.34), reading(0.36)]), []);
});

Deno.test("held size: no reading, and sizes that are not numbers, are named and never pass", () => {
  assertEquals(heldSizeProblems("p", []).length, 1);
  for (const value of NUMERIC_EDGES) {
    const found = heldSizeProblems("p", [reading(1), reading(4, { width: value })]);
    assertEquals(
      found.length === 0,
      Number.isFinite(value) && Math.abs(value - 32) <= 1,
      String(value),
    );
  }
});

Deno.test("held size: the helper reads each zoom and throws a StoryCheckError for a scaling part", async () => {
  const seen: number[] = [];
  await expectHeldSize("a handle", (zoom) => {
    seen.push(zoom);
    return Promise.resolve(reading(zoom));
  });
  assertEquals(seen, [...HELD_SIZE_ZOOMS]);
  await assertRejects(
    () => expectHeldSize("a chip", (zoom) => Promise.resolve(reading(zoom, { width: 20 * zoom }))),
    StoryCheckError,
    "a chip is",
  );
  await assertRejects(
    () => expectHeldSize("a halo", () => Promise.resolve(null)),
    StoryCheckError,
    "a halo is not drawn at 25%",
  );
});

Deno.test("held size: part names with prototype words and script are only text", () => {
  for (const word of [...PROTOTYPE_WORDS, "<img src=x onerror=alert(1)>"]) {
    assertStringIncludes(
      heldSizeProblems(word, [reading(1), reading(4, { width: 99 })])[0] ?? "",
      word,
    );
  }
});

Deno.test("held size: readings a play took are judged the same way; hostile ones are named", () => {
  expectHeldReadings("the pin", HELD_SIZE_ZOOMS.map((zoom) => reading(zoom)));
  const scaling = HELD_SIZE_ZOOMS.map((zoom) => reading(zoom, { width: 24 * zoom }));
  assertRejectsSync(() => expectHeldReadings("the pin", scaling), "the pin is 24 by 32 px at 100%");
  assertRejectsSync(() => expectHeldReadings("the pin", []), "was not read at any zoom");
  for (const word of PROTOTYPE_WORDS) {
    assertRejectsSync(
      () => expectHeldReadings(word, [reading(0.25), reading(1, { width: Number.NaN })]),
      word,
    );
  }
});

/**
 * Asserts that `run` throws a StoryCheckError whose message holds `words`.
 */
function assertRejectsSync(run: () => void, words: string): void {
  try {
    run();
  } catch (error) {
    if (error instanceof StoryCheckError) return assertStringIncludes(error.message, words);
    throw error;
  }
  throw new StoryCheckError(`nothing was thrown for ${words}`);
}
