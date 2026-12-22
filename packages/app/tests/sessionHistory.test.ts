/**
 * @module
 * Tests for the one undo order across an edit's fields (../src/editing/sessionHistory.ts).
 */
import { assertEquals } from "@std/assert";
import {
  type HistoryField,
  MAX_SESSION_STEPS,
  SessionHistory,
} from "../src/editing/sessionHistory.ts";

/**
 * Fields whose own histories count their steps, logging each undo and redo.
 */
function fields(log: string[], depths: Record<string, number>): Map<string, HistoryField> {
  const made = new Map<string, HistoryField>();
  for (const name of Object.keys(depths)) {
    made.set(name, {
      undo: () => {
        if ((depths[name] ?? 0) === 0) return false;
        depths[name] = (depths[name] ?? 0) - 1;
        log.push(`undo ${name}`);
        return true;
      },
      redo: () => {
        depths[name] = (depths[name] ?? 0) + 1;
        log.push(`redo ${name}`);
        return true;
      },
    });
  }
  return made;
}

Deno.test("session history: undo and redo go across fields in the order things were typed", () => {
  const history = new SessionHistory<string>();
  const log: string[] = [];
  const depths = { title: 0, text: 0 };
  const all = fields(log, depths);
  history.stepped("title", 0);
  history.stepped("text", 0);
  history.typed("title", 1);
  history.typed("text", 1);
  history.typed("text", 1);
  history.typed("title", 2);
  depths.title = 2;
  depths.text = 1;
  assertEquals(history.sizes, { undo: 3, redo: 0 }, "typing merged into a step adds none");
  assertEquals([history.undo(all), history.undo(all), history.redo(all)], [
    "title",
    "text",
    "text",
  ]);
  assertEquals(log, ["undo title", "undo text", "redo text"]);
  // New typing ends what could be redone: the field's depth after its own undo, then a step.
  history.stepped("title", 1);
  history.typed("title", 2);
  assertEquals(history.sizes.redo, 0);
});

Deno.test("session history: undo past the start does nothing and reaches nothing else", () => {
  const history = new SessionHistory<string>();
  const log: string[] = [];
  const all = fields(log, { text: 0 });
  assertEquals([history.undo(all), history.redo(all)], [null, null]);
  history.typed("text", 1);
  // A field whose own history has nothing left is passed over.
  assertEquals(history.undo(all), null);
  assertEquals(history.undo(new Map()), null);
  assertEquals(log, []);
});

Deno.test("session history: a long edit keeps its newest steps, a shrinking depth adds none", () => {
  const history = new SessionHistory<string>();
  for (let step = 1; step <= MAX_SESSION_STEPS + 20; step++) history.typed("text", step);
  assertEquals(history.sizes.undo, MAX_SESSION_STEPS);
  history.typed("text", 3);
  history.typed("text", Number.NaN);
  assertEquals(history.sizes.undo, MAX_SESSION_STEPS);
});
