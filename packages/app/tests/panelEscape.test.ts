/**
 * @module
 * Tests for `ownsPanelEscape` (../src/keyboard/shortcutDispatcher.ts, #2636): Escape aimed at a
 * control inside a docked panel is the panel's to close, never the board's.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ownsOverlayKey, ownsPanelEscape } from "../src/keyboard/shortcutDispatcher.ts";
import type { KeyPress } from "../src/keyboard/keyPress.ts";

/**
 * A press of `key` with no modifier.
 */
function press(key: string): KeyPress {
  return { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
}

/**
 * A stand-in for a DOM element that sits inside what `selectors` name, a docked panel for true, or
 * nothing.
 */
class FakeElement extends EventTarget {
  readonly #inside: readonly string[];
  constructor(inside: boolean | readonly string[]) {
    super();
    this.#inside = inside === true ? ["[data-docked-panel]"] : inside === false ? [] : inside;
  }
  closest(selector: string): object | null {
    return this.#inside.includes(selector) ? {} : null;
  }
}

/**
 * What the navigation panel answers to: docked beside the screen, and over it in a small window.
 */
const DOCKED = [".nui-nav-panel"];
const OVERLAY = [".nui-nav-panel", ".nui-nav-panel[data-mode='overlay']"];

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

Deno.test("panel escape: Escape in the navigation panel is the panel's, docked or over the screen", () => {
  withElements(() => {
    for (const panel of [DOCKED, OVERLAY]) {
      assertEquals(ownsPanelEscape("control", press("Escape"), new FakeElement(panel)), true);
    }
    // The panel itself holds the keyboard as the overlay opens, and is no control.
    assertEquals(ownsOverlayKey(press("Escape"), new FakeElement(OVERLAY)), true);
  });
});

Deno.test("overlay keys: no plain key reaches the board behind the navigation, and the chords do", () => {
  withElements(() => {
    const over = new FakeElement(OVERLAY);
    for (const key of ["Delete", "Backspace", "v", "ArrowLeft", "Enter", ...PROTOTYPE_WORDS]) {
      assertEquals(ownsOverlayKey(press(key), over), true, key);
      assertEquals(ownsOverlayKey(press(key), new FakeElement(DOCKED)), false, key);
      assertEquals(ownsOverlayKey(press(key), new FakeElement(false)), false, key);
    }
    for (const chord of ["ctrlKey", "metaKey", "altKey"] as const) {
      assertEquals(ownsOverlayKey({ ...press("z"), [chord]: true }, over), false, chord);
    }
  });
  assertEquals(ownsOverlayKey(press("Delete"), null), false);
  assertEquals(ownsOverlayKey(press("Delete"), new EventTarget()), false);
});
