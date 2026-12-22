import { assertEquals } from "@std/assert";
import { railLetter } from "../src/keyboard/shortcutDispatcher.ts";
import type { KeyPress } from "../src/keyboard/keyPress.ts";

/**
 * A press of `key` with `held` modifiers.
 */
function press(key: string, held: Partial<KeyPress> = {}): KeyPress {
  return { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...held };
}

/**
 * A stand-in for a DOM element inside the tool rail, or not.
 */
class FakeElement extends EventTarget {
  readonly #inRail: boolean;
  constructor(inRail: boolean) {
    super();
    this.#inRail = inRail;
  }
  closest(selector: string): object | null {
    return selector === ".nui-tool-rail" && this.#inRail ? {} : null;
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

Deno.test("rail letter: a tool's letter on the rail is the tools', the first key after Escape too", () => {
  withElements(() => {
    const slot = new FakeElement(true);
    assertEquals(railLetter(press("n"), slot), true);
    assertEquals(railLetter(press("F", { shiftKey: true }), slot), true);
    // Another toolbar keeps its single keys (#64), and the rail keeps Delete and its chords.
    assertEquals(railLetter(press("n"), new FakeElement(false)), false);
    assertEquals(railLetter(press("Delete"), slot), false);
    assertEquals(railLetter(press("Backspace"), slot), false);
    assertEquals(railLetter(press("c", { ctrlKey: true }), slot), false);
    assertEquals(railLetter(press("x", { altKey: true }), slot), false);
  });
  // With no page, or aimed at nothing, nothing is the rail's.
  assertEquals(railLetter(press("n"), null), false);
});
