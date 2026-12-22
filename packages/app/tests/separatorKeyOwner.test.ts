/**
 * @module
 * Tests for `ownsSeparatorKey` (../src/keyboard/shortcutDispatcher.ts, #3175): a plain arrow, Home or End
 * aimed at a focused separator, the docked chat's resize edge, is the separator's own and never pans the
 * board.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ownsSeparatorKey } from "../src/keyboard/shortcutDispatcher.ts";
import type { KeyPress } from "../src/keyboard/keyPress.ts";

/**
 * A press of `key`, with the modifiers asked.
 */
function press(key: string, held: Partial<Omit<KeyPress, "key">> = {}): KeyPress {
  return { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...held };
}

/**
 * A stand-in for a DOM element with a role and, or not, a tab stop.
 */
class FakeElement extends EventTarget {
  readonly #role: string | null;
  readonly #tabbable: boolean;
  constructor(role: string | null, tabbable = true) {
    super();
    this.#role = role;
    this.#tabbable = tabbable;
  }
  getAttribute(name: string): string | null {
    return name === "role" ? this.#role : null;
  }
  hasAttribute(name: string): boolean {
    return name === "tabindex" && this.#tabbable;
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

Deno.test("separator key owner: the arrows, Home and End on a focused separator are its own", () => {
  withElements(() => {
    const edge = new FakeElement("separator");
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]) {
      assertEquals(ownsSeparatorKey(edge, press(key)), true, key);
    }
  });
});

Deno.test("separator key owner: other keys, modifiers, roles and targets are the board's", () => {
  withElements(() => {
    const edge = new FakeElement("separator");
    assertEquals(ownsSeparatorKey(edge, press("a")), false);
    assertEquals(ownsSeparatorKey(edge, press("Delete")), false);
    for (
      const held of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]
    ) {
      assertEquals(ownsSeparatorKey(edge, press("ArrowLeft", held)), false);
    }
    assertEquals(ownsSeparatorKey(new FakeElement("separator", false), press("ArrowLeft")), false);
    assertEquals(ownsSeparatorKey(new FakeElement("button"), press("ArrowLeft")), false);
    assertEquals(ownsSeparatorKey(new FakeElement(null), press("ArrowLeft")), false);
    assertEquals(ownsSeparatorKey(null, press("ArrowLeft")), false);
    assertEquals(ownsSeparatorKey(new EventTarget(), press("ArrowLeft")), false);
  });
});

Deno.test("separator key owner: prototype names as keys are never owned", () => {
  withElements(() => {
    const edge = new FakeElement("separator");
    for (const word of PROTOTYPE_WORDS) assertEquals(ownsSeparatorKey(edge, press(word)), false);
  });
});
