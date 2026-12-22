/**
 * @module
 * Tests for `ownsRowMove` (../src/keyboard/shortcutDispatcher.ts, #3436, #3578): Alt with Up or Down
 * aimed at a sidebar row that names those chords in its `aria-keyshortcuts` (a row in Layers or
 * Frames) is that row's, never the board's duplicate or go back.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ownsRowMove } from "../src/keyboard/shortcutDispatcher.ts";
import type { KeyPress } from "../src/keyboard/keyPress.ts";

/**
 * A press of `key`, with the modifiers asked.
 */
function press(key: string, held: Partial<Omit<KeyPress, "key">> = {}): KeyPress {
  return { key, shiftKey: false, ctrlKey: false, altKey: true, metaKey: false, ...held };
}

/**
 * A stand-in for a DOM element whose nearest `aria-keyshortcuts` says `keys`, inside a sidebar row or not.
 */
class FakeElement extends EventTarget {
  readonly #keys: string | null;
  readonly #inRow: boolean;
  constructor(keys: string | null, inRow = true) {
    super();
    this.#keys = keys;
    this.#inRow = inRow;
  }
  closest(selector: string): {
    getAttribute(name: string): string | null;
    closest(selector: string): object | null;
  } | null {
    const keys = this.#keys;
    // Only an element with `aria-keyshortcuts` answers the first question the dispatcher asks, and
    // only one inside a sidebar row answers the second.
    if (keys === null || !selector.includes("aria-keyshortcuts")) return null;
    return {
      getAttribute: () => keys,
      closest: (inner: string) => this.#inRow && inner.includes("sidebar-item") ? {} : null,
    };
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

Deno.test("row move owner: a row that names Alt+ArrowUp and Alt+ArrowDown keeps both", () => {
  withElements(() => {
    const row = new FakeElement("Alt+ArrowUp Alt+ArrowDown");
    assertEquals(ownsRowMove(row, press("ArrowUp")), true);
    assertEquals(ownsRowMove(row, press("ArrowDown")), true);
    assertEquals(ownsRowMove(new FakeElement("F2 Alt+ArrowUp"), press("ArrowUp")), true);
  });
});

Deno.test("row move owner: other keys and other modifiers are the board's", () => {
  withElements(() => {
    const row = new FakeElement("Alt+ArrowUp Alt+ArrowDown");
    assertEquals(ownsRowMove(row, press("ArrowLeft")), false);
    assertEquals(ownsRowMove(row, press("ArrowUp", { altKey: false })), false);
    assertEquals(ownsRowMove(row, press("ArrowUp", { shiftKey: true })), false);
    assertEquals(ownsRowMove(row, press("ArrowUp", { ctrlKey: true })), false);
    assertEquals(ownsRowMove(row, press("ArrowUp", { metaKey: true })), false);
    // A row that names only Up leaves Down to the board.
    assertEquals(ownsRowMove(new FakeElement("Alt+ArrowUp"), press("ArrowDown")), false);
    // The title bar's Back button names Alt+ArrowUp too but is no sidebar row: the board keeps it.
    assertEquals(ownsRowMove(new FakeElement("Alt+ArrowUp", false), press("ArrowUp")), false);
  });
});

Deno.test("row move owner: an element outside a row, or a look-alike name, leaves it to the board", () => {
  withElements(() => {
    assertEquals(ownsRowMove(new FakeElement(null), press("ArrowUp")), false);
    assertEquals(ownsRowMove(new FakeElement(""), press("ArrowUp")), false);
    assertEquals(ownsRowMove(new FakeElement("Alt+ArrowUpp"), press("ArrowUp")), false);
    assertEquals(ownsRowMove(new FakeElement("alt+arrowup"), press("ArrowUp")), false);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(ownsRowMove(new FakeElement(word), press("ArrowUp")), false, word);
    }
  });
  assertEquals(ownsRowMove(null, press("ArrowUp")), false);
  assertEquals(ownsRowMove(new EventTarget(), press("ArrowUp")), false);
});
