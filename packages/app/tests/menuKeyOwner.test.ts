/**
 * @module
 * Tests for `ownsMenuKey` (../src/keyboard/shortcutDispatcher.ts, #148): Shift+F10 and the menu
 * key aimed at an element that opens its own menu on them, as its `aria-keyshortcuts` says (the
 * title bar's path parts), are that element's and never open the board's context menu.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ownsMenuKey } from "../src/keyboard/shortcutDispatcher.ts";
import type { KeyPress } from "../src/keyboard/keyPress.ts";

/**
 * A press of `key`, Shift held when asked.
 */
function press(key: string, shiftKey = false): KeyPress {
  return { key, shiftKey, ctrlKey: false, altKey: false, metaKey: false };
}

/**
 * A stand-in for a DOM element whose nearest ancestor with `aria-keyshortcuts` says `keys`.
 */
class FakeElement extends EventTarget {
  readonly #keys: string | null;
  constructor(keys: string | null) {
    super();
    this.#keys = keys;
  }
  closest(_selector: string): { getAttribute(name: string): string | null } | null {
    const keys = this.#keys;
    return keys === null ? null : { getAttribute: () => keys };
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

Deno.test("menu key owner: a path part that names Shift+F10 keeps it and the menu key", () => {
  withElements(() => {
    const part = new FakeElement("F2 Shift+F10");
    assertEquals(ownsMenuKey(part, press("F10", true)), true);
    assertEquals(ownsMenuKey(new FakeElement("Shift+F10 ContextMenu"), press("ContextMenu")), true);
    // Other keys, and F10 without Shift, are the board's as before.
    assertEquals(ownsMenuKey(part, press("F10")), false);
    assertEquals(ownsMenuKey(part, press("F2")), false);
    assertEquals(ownsMenuKey(part, press("Delete", true)), false);
  });
});

Deno.test("menu key owner: an element that names no menu key leaves it to the board", () => {
  withElements(() => {
    assertEquals(ownsMenuKey(new FakeElement(null), press("F10", true)), false);
    assertEquals(ownsMenuKey(new FakeElement(""), press("F10", true)), false);
    // A look-alike name is not the key.
    assertEquals(ownsMenuKey(new FakeElement("Shift+F1O"), press("F10", true)), false);
    assertEquals(ownsMenuKey(new FakeElement("shift+f10x"), press("F10", true)), false);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(ownsMenuKey(new FakeElement(word), press("F10", true)), false, word);
    }
  });
  // Without a page, or aimed at nothing, no element owns it.
  assertEquals(ownsMenuKey(null, press("F10", true)), false);
  assertEquals(ownsMenuKey(new EventTarget(), press("ContextMenu")), false);
});
