/**
 * Undo and Redo from the history depth (#1738, protocol 59): each names the step it would take
 * when the core says ("Undo Move blocks"), reads plain when it does not, and with nothing to take
 * is off with its reason; two depths are the same only when their labels are too.
 */
import { assertEquals } from "@std/assert";
import { railStep, sameDepth, stepControl } from "../src/historyDepth.ts";

Deno.test("history depth: Undo and Redo name their step, or say why they are off", () => {
  const depth = { undo: 2, redo: 1, undoLabel: "Move blocks", redoLabel: "Rename a board" };
  assertEquals(stepControl("undo", depth), { label: "Undo Move blocks", disabled: null });
  assertEquals(stepControl("redo", depth), { label: "Redo Rename a board", disabled: null });
  assertEquals(stepControl("undo", { undo: 1, redo: 0 }), { label: "Undo", disabled: null });
  assertEquals(stepControl("undo", { undo: 1, redo: 0, undoLabel: "   " }).label, "Undo");
  assertEquals(stepControl("undo", { undo: 0, redo: 0, undoLabel: "Stale" }), {
    label: "Undo",
    disabled: "Nothing to undo",
  });
  assertEquals(stepControl("redo", { undo: 0, redo: 0 }).disabled, "Nothing to redo");
  assertEquals(
    stepControl("undo", { undo: 1, redo: 0, undoLabel: "<b>x</b>" }).label,
    "Undo <b>x</b>",
  );
});

Deno.test("history depth: the same depth needs the same labels", () => {
  assertEquals(sameDepth({ undo: 1, redo: 0 }, { undo: 1, redo: 0 }), true);
  assertEquals(
    sameDepth({ undo: 1, redo: 0, undoLabel: "A" }, { undo: 1, redo: 0, undoLabel: "B" }),
    false,
  );
  assertEquals(sameDepth({ undo: 1, redo: 0 }, { undo: 2, redo: 0 }), false);
});

Deno.test("history depth: the rail reads the step it would take and why it is off (#1715)", () => {
  const depth = { undo: 2, redo: 0, undoLabel: "Move 3 blocks", redoLabel: "Stale" };
  assertEquals(railStep("undo", depth), { step: "Move 3 blocks", reason: "Nothing to undo" });
  // With nothing to redo a stale name never reads; the reason does.
  assertEquals(railStep("redo", depth), { step: "", reason: "Nothing to redo" });
  assertEquals(railStep("undo", { undo: 1, redo: 0 }).step, "");
  assertEquals(railStep("undo", { undo: 1, redo: 0, undoLabel: "   " }).step, "");
  // Words from the core pass through as plain text; the kit reads them as text, never markup.
  assertEquals(railStep("undo", { undo: 1, redo: 0, undoLabel: "<b>x</b>" }).step, "<b>x</b>");
});
