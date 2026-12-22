/**
 * @module
 * Tests for the rail's Undo and Redo tooltip (../src/railHistoryTooltip.ts, #1715): the ids that
 * keep it apart from a slot's tooltip, the words it reads, and the button an event is aimed at.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import {
  historyButtonStep,
  historyFace,
  historyKeys,
  historyStepOf,
  historyTooltipId,
} from "../src/railHistoryTooltip.ts";

/**
 * A stand-in for a DOM element: a button with an id inside the history group or not.
 */
class FakeElement extends EventTarget {
  readonly id: string;
  readonly #inHistory: boolean;
  constructor(id: string, inHistory: boolean) {
    super();
    this.id = id;
    this.#inHistory = inHistory;
  }
  closest(selector: string): FakeElement | null {
    return this.#inHistory && selector === ".nui-tool-rail__history button" ? this : null;
  }
}

/**
 * Runs `check` with FakeElement standing in for the page's Element.
 */
function withElements(check: () => void): void {
  const had = Reflect.get(globalThis, "Element");
  Reflect.set(globalThis, "Element", FakeElement);
  try {
    check();
  } finally {
    Reflect.set(globalThis, "Element", had);
  }
}

Deno.test("rail history tooltip: ids name a step and never a slot", () => {
  assertEquals(historyStepOf(historyTooltipId("undo")), "undo");
  assertEquals(historyStepOf(historyTooltipId("redo")), "redo");
  for (
    const id of [null, "select", "sticky", "history:", "history:other", "", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(historyStepOf(id), null, String(id));
  }
});

Deno.test("rail history tooltip: it reads the step, or the reason while off, and the key", () => {
  const depth = { undo: 2, redo: 0, undoLabel: "Move 3 blocks" };
  const undoKey = APP_KEY_MAP.label("board.history.undo");
  assertEquals(historyFace("undo", depth), {
    icon: "undo-2",
    label: "Undo Move 3 blocks",
    ...(undoKey === undefined ? {} : { key: undoKey }),
  });
  assertEquals(undoKey, "Ctrl Z");
  // Off: the reason first, never a stale step.
  assertEquals(historyFace("redo", { ...depth, redoLabel: "Stale" }).label, "Nothing to redo");
  // The key is the one the key map reports (B23: one table for every surface), never typed here;
  // Redo reads as the Edit menu reads it, its first binding.
  assertEquals(historyFace("redo", depth).key, APP_KEY_MAP.label("board.history.redo"));
  assertEquals(historyFace("redo", depth).key, "Ctrl Shift Z");
  assertEquals(historyFace("undo", { undo: 1, redo: 0 }).label, "Undo");
});

Deno.test("rail history tooltip: an event is aimed at a history button by its part id", () => {
  withElements(() => {
    assertEquals(historyButtonStep(new FakeElement("board-rail-undo", true)), "undo");
    assertEquals(historyButtonStep(new FakeElement("board-rail-redo", true)), "redo");
    // A look-alike id outside the group, or a button with another id, is not one.
    assertEquals(historyButtonStep(new FakeElement("board-rail-undo", false)), null);
    assertEquals(historyButtonStep(new FakeElement("board-rail-undo-more", true)), null);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(historyButtonStep(new FakeElement(word, true)), null, word);
    }
  });
  assertEquals(historyButtonStep(null), null);
  assertEquals(historyButtonStep(new EventTarget()), null);
});

Deno.test("rail history tooltip: the keys given to the kit rail are the key map's (#1715)", () => {
  // What toolRail.tsx spreads into the kit's Undo and Redo, so a screen reader and the bubble say
  // the same key and a remapped key reads as it runs.
  assertEquals(historyKeys(), {
    undoKbd: APP_KEY_MAP.label("board.history.undo"),
    redoKbd: APP_KEY_MAP.label("board.history.redo"),
  });
  assertEquals(historyKeys().undoKbd, "Ctrl Z");
  assertEquals(historyKeys().redoKbd, "Ctrl Shift Z");
});
