/**
 * @module
 * Tests for the keyboard inside the chrome's small toolbars (../src/toolbarKeys.ts): the arrows
 * along the toolbar move and wrap, Home and End go to the ends, Escape leaves for the board, the
 * arrows across it and every other key do nothing, hostile positions and counts never throw, and
 * a press with the pointer keeps the keyboard where it was.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { keepKeyboard, toolbarStep } from "../src/toolbarKeys.ts";

Deno.test("toolbar keys: the arrows along a bar move and wrap; Home and End go to the ends", () => {
  assertEquals(toolbarStep("ArrowRight", 0, 3, "horizontal"), { to: 1 });
  assertEquals(toolbarStep("ArrowRight", 2, 3, "horizontal"), { to: 0 }, "past the end wraps");
  assertEquals(toolbarStep("ArrowLeft", 0, 3, "horizontal"), { to: 2 }, "before the start wraps");
  assertEquals(toolbarStep("ArrowLeft", 2, 3, "horizontal"), { to: 1 });
  assertEquals(toolbarStep("Home", 2, 3, "horizontal"), { to: 0 });
  assertEquals(toolbarStep("End", 0, 3, "horizontal"), { to: 2 });
  // A column runs Up and Down.
  assertEquals(toolbarStep("ArrowDown", 0, 2, "vertical"), { to: 1 });
  assertEquals(toolbarStep("ArrowUp", 0, 2, "vertical"), { to: 1 });
  // One control: every move stays on it.
  assertEquals(toolbarStep("ArrowRight", 0, 1, "horizontal"), { to: 0 });
  assertEquals(toolbarStep("ArrowLeft", 0, 1, "horizontal"), { to: 0 });
});

Deno.test("toolbar keys: Escape leaves for the board; the cross arrows and other keys do nothing", () => {
  assertEquals(toolbarStep("Escape", 1, 3, "horizontal"), { leave: true });
  assertEquals(toolbarStep("Escape", 0, 0, "vertical"), { leave: true }, "even with nothing on it");
  // Up and Down on a row, Left and Right on a column, belong to nobody: the board does not nudge.
  assertEquals(toolbarStep("ArrowUp", 1, 3, "horizontal"), undefined);
  assertEquals(toolbarStep("ArrowRight", 0, 2, "vertical"), undefined);
  for (const key of ["Enter", " ", "Tab", "a", "Delete", ...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(toolbarStep(key, 0, 3, "horizontal"), undefined, JSON.stringify(key));
  }
});

Deno.test("toolbar keys: a focus off the controls starts from the ends; hostile numbers move nothing", () => {
  // The keyboard on the bar but on no control (a dimmed one went): Right takes the first.
  assertEquals(toolbarStep("ArrowRight", -1, 3, "horizontal"), { to: 0 });
  assertEquals(toolbarStep("ArrowLeft", -1, 3, "horizontal"), { to: 2 });
  for (const value of NUMERIC_EDGES) {
    const step = toolbarStep("ArrowRight", value, 3, "horizontal");
    const valid = Number.isInteger(value) && value >= 0 && value < 3;
    if (!valid) assertEquals(step, { to: 0 }, `at ${value}`);
    const counted = toolbarStep("ArrowRight", 0, value, "horizontal");
    if (!(Number.isInteger(value) && value > 0)) assertEquals(counted, undefined, `count ${value}`);
  }
  assertEquals(toolbarStep("ArrowRight", 0, 0, "horizontal"), undefined, "nothing to move to");
});

Deno.test("toolbar keys: a press with the pointer keeps the keyboard where it was", () => {
  let prevented = 0;
  keepKeyboard({ preventDefault: () => prevented++ });
  assertEquals(prevented, 1, "the press's default focus is stopped");
});
