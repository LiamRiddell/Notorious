/**
 * The page's dialog exits (design specification §4.9, #1713): off the page there is no overlay to
 * keep, and anything that is not an element is never taken for one. The copy held one beat is
 * played on the page by the `Overlays/Dialog motion` stories.
 */
import { assert, assertEquals } from "@std/assert";
import {
  DIALOG_EXIT_MS,
  type Focusable,
  leavingOverlay,
  rememberOpener,
  returnKeyboard,
} from "../src/dialogExit.ts";
import { holdMenuExit, MENU_EXIT_MS } from "../src/menuExit.ts";

Deno.test("dialog exit: nothing that is not an element is an overlay", () => {
  for (
    const node of [null, undefined, 0, "", "<div class='nui-overlay'>", { matches: () => true }]
  ) {
    assertEquals(leavingOverlay(node), null);
  }
});

Deno.test("dialog exit: a dialog's copy is held for its own exit, duration-dialog, longer than a menu's", () => {
  assertEquals(DIALOG_EXIT_MS, 250);
  assert(DIALOG_EXIT_MS > MENU_EXIT_MS);
  const asked: number[] = [];
  const marks = new Map<string, string>();
  const element = {
    setAttribute: (name: string, value: string) => void marks.set(name, value),
    hasAttribute: (name: string) => marks.has(name),
  };
  const clock = {
    reduced: () => false,
    later: (_run: () => void, ms: number) => {
      asked.push(ms);
      return () => {};
    },
  };
  holdMenuExit(element, () => {}, clock, DIALOG_EXIT_MS);
  assertEquals(asked, [DIALOG_EXIT_MS]);
  assert(marks.has("data-menu-closing") && marks.has("inert"));
  // A menu left to the default keeps its own beat.
  marks.clear();
  holdMenuExit(element, () => {}, clock);
  assertEquals(asked, [DIALOG_EXIT_MS, MENU_EXIT_MS]);
});

Deno.test("dialog exit: with reduced motion, or no element, the copy goes at once", () => {
  let done = 0;
  const clock = { reduced: () => true, later: () => () => {} };
  const element = { setAttribute: () => {}, hasAttribute: () => false };
  holdMenuExit(element, () => done++, clock, DIALOG_EXIT_MS);
  holdMenuExit(null, () => done++, { ...clock, reduced: () => false }, Number.NaN);
  assertEquals(done, 2);
});

/**
 * A control that records how often it was given the keyboard, and a page whose focused element is
 * set by the test.
 */
function control(connected = true): Focusable & { taken: number } {
  const own = {
    taken: 0,
    isConnected: connected,
    focus() {
      own.taken += 1;
    },
  };
  return own;
}

/**
 * An overlay on a page whose focused element is `active` (the body, `body`, when nothing has it).
 */
function overlayOn(active: Focusable | null, body: object) {
  return { ownerDocument: { activeElement: active, body } };
}

Deno.test("dialog exit: the keyboard goes back to what opened the dialog once it left and the body has it", () => {
  const body = {};
  const opener = control();
  const overlay = overlayOn(opener, body);
  rememberOpener(overlay);
  // The dialog took the keyboard and left: the body has it.
  const left = { ownerDocument: { activeElement: null, body } };
  Object.assign(overlay, left);
  returnKeyboard(overlay);
  assertEquals(opener.taken, 1);
  // It is given back once: a second leaving finds nothing remembered.
  returnKeyboard(overlay);
  assertEquals(opener.taken, 1);
});

Deno.test("dialog exit: the control last pressed outside a dialog is its opener even when the kit already moved the keyboard in", () => {
  const body = {};
  const opener = control();
  const inside = control();
  // The keyboard is already in the dialog as the page sees the overlay come.
  const overlay = overlayOn(inside, body);
  rememberOpener(overlay, opener);
  Object.assign(overlay, { ownerDocument: { activeElement: null, body } });
  returnKeyboard(overlay);
  assertEquals([opener.taken, inside.taken], [1, 0]);
  // A pressed control that has left the page is not taken for it: the focused one is.
  const gone = control(false);
  const second = overlayOn(gone, body);
  rememberOpener(second, control(false));
  Object.assign(second, { ownerDocument: { activeElement: null, body } });
  returnKeyboard(second);
  assertEquals(gone.taken, 0, "gone with the dialog, so nothing is given");
});

Deno.test("dialog exit: the keyboard is left where the person or the page put it", () => {
  const body = {};
  const opener = control();
  const elsewhere = control();
  const overlay = overlayOn(opener, body);
  rememberOpener(overlay);
  Object.assign(overlay, { ownerDocument: { activeElement: elsewhere, body } });
  returnKeyboard(overlay);
  assertEquals([opener.taken, elsewhere.taken], [0, 0]);
});

Deno.test("dialog exit: an opener that left the page, or none, is given nothing and nothing throws", () => {
  const body = {};
  const gone = control(false);
  const overlay = overlayOn(gone, body);
  rememberOpener(overlay);
  Object.assign(overlay, { ownerDocument: { activeElement: null, body } });
  returnKeyboard(overlay);
  assertEquals(gone.taken, 0);
  // The body had the keyboard as the dialog came: nothing is kept to give back.
  const bare = overlayOn(null, body);
  rememberOpener(bare);
  returnKeyboard(bare);
  const onBody = { ownerDocument: { activeElement: control(), body } };
  Object.assign(onBody.ownerDocument, { activeElement: body });
  rememberOpener(onBody);
  returnKeyboard(onBody);
});
