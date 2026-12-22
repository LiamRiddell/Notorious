/**
 * @module
 * Tests for `ownsPanelEscape` (../src/keyboard/shortcutDispatcher.ts, #2636): Escape aimed at a
 * control inside a docked panel is the panel's to close, never the board's.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ownsPanelEscape } from "../src/keyboard/shortcutDispatcher.ts";
import type { KeyPress } from "../src/keyboard/keyPress.ts";

/**
 * A press of `key` with no modifier.
 */
function press(key: string): KeyPress {
  return { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
}

/**
 * A stand-in for a DOM element that sits inside a docked panel or not.
 */
class FakeElement extends EventTarget {
  readonly #inPanel: boolean;
  constructor(inPanel: boolean) {
    super();
    this.#inPanel = inPanel;
  }
  closest(selector: string): object | null {
    return this.#inPanel && selector === "[data-docked-panel]" ? {} : null;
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

Deno.test("panel escape: Escape on a control inside a docked panel is the panel's", () => {
  withElements(() => {
    assertEquals(ownsPanelEscape("control", press("Escape"), new FakeElement(true)), true);
  });
});

Deno.test("panel escape: other keys, other focus and controls outside a panel are the board's", () => {
  withElements(() => {
    const inside = new FakeElement(true);
    assertEquals(ownsPanelEscape("control", press("Delete"), inside), false);
    assertEquals(ownsPanelEscape("control", press("Escape"), new FakeElement(false)), false);
    // Typing keeps Escape for the field, a toolbar and a layer have their own rules.
    for (const focus of ["text", "toolbar", "layer", "board"] as const) {
      assertEquals(ownsPanelEscape(focus, press("Escape"), inside), false, focus);
    }
    // A look-alike key is not Escape.
    for (const word of ["escape", "Esc", "Escape ", ...PROTOTYPE_WORDS]) {
      assertEquals(ownsPanelEscape("control", press(word), inside), false, word);
    }
  });
  // Without a page, or aimed at nothing, no panel owns it.
  assertEquals(ownsPanelEscape("control", press("Escape"), null), false);
  assertEquals(ownsPanelEscape("control", press("Escape"), new EventTarget()), false);
});
