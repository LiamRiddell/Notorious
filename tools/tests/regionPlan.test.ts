/**
 * @module
 * The check the everyday run makes of F6 on the built app (#1731): the regions the keyboard visited
 * from the board go round to the board again through the title bar and the tool rail, no press
 * stays where it was or leaves every region, and Shift+F6 from the board goes to the region before
 * it. Hostile: names that are not regions, an empty run, a ring that never closes.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { KEYS } from "../smoke/pageDriver.ts";
import { MAX_REGION_PRESSES, REQUIRED_REGIONS, ringProblem } from "../smoke/regionPlan.ts";

/**
 * The ring of a bare window: the controls, the title bar, the rail, the people and the board.
 */
const RING = ["view", "title", "tools", "people", "board"];

Deno.test("region plan: F6 round the window and Shift+F6 back is no problem", () => {
  assertEquals(ringProblem(RING, ["people"]), null);
  // More regions in the ring (a panel, the toasts) change nothing.
  const longer = ["toolbar", "panel", "view", "toasts", "title", "tools", "people", "board"];
  assertEquals(ringProblem(longer, ["people"]), null);
});

Deno.test("region plan: a ring that is not round, missing a region or stuck is named", () => {
  assertStringIncludes(ringProblem([], []) ?? "", "never pressed");
  assertStringIncludes(ringProblem(["view", "title"], ["x"]) ?? "", "did not come back");
  assertStringIncludes(ringProblem(["view", "view", "board"], ["view"]) ?? "", "press 2 stayed");
  assertStringIncludes(ringProblem(["board"], ["board"]) ?? "", "press 1 stayed");
  assertStringIncludes(ringProblem(["view", "", "board"], ["view"]) ?? "", "out of every region");
  assertStringIncludes(ringProblem(["view", "title", "board"], ["view"]) ?? "", "never reached");
  assertStringIncludes(ringProblem(RING, ["title"]) ?? "", "Shift+F6");
  assertStringIncludes(ringProblem(RING, []) ?? "", "nowhere");
});

Deno.test("region plan: the required regions are the window's always-present ones", () => {
  assertEquals([...REQUIRED_REGIONS], ["title", "tools", "board"]);
  assertEquals(Object.isFrozen(REQUIRED_REGIONS), true);
  assertEquals(MAX_REGION_PRESSES > RING.length, true);
});

Deno.test("region plan: names that are not regions never satisfy the ring", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(ringProblem([word, "board"], ["view"]) !== null, true, word);
    assertEquals(ringProblem(RING, [word]) !== null, true, word);
  }
});

Deno.test("region plan: F6 is a key the run can press", () => {
  assertEquals(KEYS.F6, { code: "F6", keyCode: 117 });
});
