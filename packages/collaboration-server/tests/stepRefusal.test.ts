/**
 * @module
 * An undo or redo the board refuses, in words (#839): the number of the edit the board refused
 * is never shown to the person, a reason that started with it is told as the step, and a reason
 * that names no edit is told as it is.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, TEXT_EDGES } from "#test-kit";
import { stepRefusal } from "../src/stepRefusal.ts";

Deno.test("step refusal: a reason naming an edit is told as the step", () => {
  assertEquals(stepRefusal("undo", "edit 2: no block x"), "can't undo: no block x");
  assertEquals(stepRefusal("redo", "edit 13: block x exists"), "can't redo: block x exists");
});

Deno.test("step refusal: a lock's reason keeps its own sentence without the edit's number", () => {
  assertEquals(
    stepRefusal("undo", "Locked by Scout. Unlock block s2 to change it (edit 1)"),
    "Locked by Scout. Unlock block s2 to change it",
  );
});

Deno.test("step refusal: a reason that names no edit is told as it is", () => {
  assertEquals(stepRefusal("undo", "the text is too long"), "the text is too long");
  assertEquals(stepRefusal("redo", "an edit 2: inside"), "an edit 2: inside", "not at the start");
});

Deno.test("step refusal: boundary: an empty reason, or one that is only an edit's number", () => {
  assertEquals(stepRefusal("undo", ""), "can't undo: the board refused it");
  assertEquals(stepRefusal("undo", "edit 1: "), "can't undo: the board refused it");
  assertEquals(stepRefusal("redo", "   "), "can't redo: the board refused it");
  assertEquals(stepRefusal("undo", "edit 99999999999: x"), "can't undo: x");
});

Deno.test("step refusal: hostile: text of every kind is kept as text", () => {
  for (const text of TEXT_EDGES) {
    const told = stepRefusal("undo", `edit 1: ${text}`);
    const words = text.trim();
    assertEquals(told, words === "" ? "can't undo: the board refused it" : `can't undo: ${words}`);
  }
});

Deno.test("step refusal: hostile: a long reason is read once, in linear time", () => {
  const long = `edit 1: ${"edit 1: ".repeat(100_000)}(edit 2)`;
  const started = performance.now();
  const told = stepRefusal("undo", long);
  assertEquals(told.startsWith("can't undo: edit 1: "), true, "only the leading number goes");
  assertEquals(told.endsWith("edit 1:"), true, "and the trailing one");
  // Spaces that never end in an edit's number are not read again from each one.
  assertEquals(
    stepRefusal("redo", `a${" ".repeat(200_000)}b(edit`),
    `a${" ".repeat(200_000)}b(edit`,
  );
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
});
