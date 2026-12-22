/// <reference lib="dom" />
import { assertEquals, assertStringIncludes } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  floorFor,
  HIT_TARGET_MIN,
  HIT_TARGET_TOUCH,
  hitTargetProblems,
  type MeasuredTarget,
} from "../harness/hitTargets.ts";

/**
 * A measured target, 24 by 24 unless said.
 */
function target(overrides: Partial<MeasuredTarget> = {}): MeasuredTarget {
  return {
    path: "<button>",
    width: 24,
    height: 24,
    inlineLink: false,
    reason: null,
    ...overrides,
  };
}

Deno.test("hit target: a target of the floor or more on both sides passes", () => {
  assertEquals(
    hitTargetProblems([target(), target({ width: 32, height: 40 })]),
    [],
  );
  assertEquals(hitTargetProblems([target({ width: 23.995, height: 24 })]), []);
  assertEquals(hitTargetProblems([]), []);
});

Deno.test("hit target: a 16 px icon button fails with its path and both sides", () => {
  const found = hitTargetProblems([
    target({ path: '<button aria-label="Close">', width: 16, height: 16 }),
  ]);
  assertEquals(found.length, 1);
  assertStringIncludes(
    found[0] ?? "",
    '<button aria-label="Close"> can be hit in 16 by 16 px',
  );
  assertStringIncludes(found[0] ?? "", "24 px floor");
  assertStringIncludes(found[0] ?? "", "data-hit-target-reason");
});

Deno.test("hit target: one short side is enough to fail", () => {
  assertEquals(
    hitTargetProblems([target({ width: 80, height: 20 })]).length,
    1,
  );
  assertEquals(
    hitTargetProblems([target({ width: 20, height: 80 })]).length,
    1,
  );
});

Deno.test("hit target: an inline link and a target with a reason are allowed, a blank reason is not", () => {
  assertEquals(
    hitTargetProblems([target({ width: 40, height: 14, inlineLink: true })]),
    [],
  );
  const edge = target({
    width: 4,
    height: 200,
    reason: "the drawn resize edge hit tests wider",
  });
  assertEquals(hitTargetProblems([edge]), []);
  assertEquals(hitTargetProblems([target({ width: 4, reason: "" })]).length, 1);
  assertEquals(
    hitTargetProblems([target({ width: 4, reason: "   " })]).length,
    1,
  );
});

Deno.test("hit target: the touch floor is 40 and a 36 px control fails it", () => {
  const rail = target({ width: 36, height: 36 });
  assertEquals(hitTargetProblems([rail], HIT_TARGET_TOUCH).length, 1);
  assertEquals(hitTargetProblems([rail], HIT_TARGET_MIN), []);
  assertEquals(
    hitTargetProblems([target({ width: 40, height: 40 })], HIT_TARGET_TOUCH),
    [],
  );
});

Deno.test("hit target: a size that is not a number is named, never passed", () => {
  for (const value of NUMERIC_EDGES) {
    const found = hitTargetProblems([target({ width: value, height: 30 })]);
    const passes = Number.isFinite(value) && value >= HIT_TARGET_MIN;
    assertEquals(found.length, passes ? 0 : 1, String(value));
  }
});

Deno.test("hit target: hostile paths and prototype names are only text in the sentence", () => {
  for (
    const word of [
      ...PROTOTYPE_WORDS,
      "<img src=x onerror=alert(1)>",
      "‮".repeat(50),
    ]
  ) {
    const found = hitTargetProblems([target({ path: word, width: 4 })]);
    assertEquals(found.length, 1);
    assertStringIncludes(found[0] ?? "", word);
  }
});

Deno.test("hit target: a story is held to the touch floor only when it says touch", () => {
  assertEquals(floorFor({ hitTarget: "touch" }), HIT_TARGET_TOUCH);
  for (
    const parameters of [{}, null, 3, "touch", { hitTarget: "Touch" }, {
      hitTarget: 40,
    }]
  ) {
    assertEquals(floorFor(parameters), HIT_TARGET_MIN);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(floorFor({ [word]: "touch" }), HIT_TARGET_MIN);
  }
});
