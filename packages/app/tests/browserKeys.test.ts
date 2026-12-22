/**
 * @module
 * Tests for the browser key guard (../src/keyboard/browserKeys.ts, #1207, ADR-0314): every one of
 * the webview's own keys is taken back on every screen (Home, Settings, a dialog, a text field),
 * as any layout types it; the reload keys stay on a development page; a Ctrl wheel never zooms
 * the page; and a right-click shows the browser's menu only in a text field or an editor.
 * Hostile: an input method composing, AltGr, keys that only look like these, prototype names,
 * events missing their fields and events of the wrong shape.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  developmentPage,
  type GuardTarget,
  keepsMenu,
  listenForBrowserKeys,
  takesBack,
} from "../src/keyboard/browserKeys.ts";
import { type KeyPress, readPress } from "../src/keyboard/keyPress.ts";
import { WEBVIEW_KEYS } from "../src/keyboard/webviewKeys.ts";

/**
 * A press of `key` on the physical key `code`, with `modifiers`.
 */
function press(key: string, code: string, modifiers: Partial<KeyPress> = {}): KeyPress {
  return {
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  };
}

/**
 * The webview's keys, each as a US keyboard sends it.
 */
const US_PRESSES: ReadonlyMap<string, KeyPress> = new Map([
  ["Ctrl+F", press("f", "KeyF", { ctrlKey: true })],
  ["F3", press("F3", "F3")],
  ["Ctrl+G", press("g", "KeyG", { ctrlKey: true })],
  ["Ctrl+P", press("p", "KeyP", { ctrlKey: true })],
  ["Ctrl+R", press("r", "KeyR", { ctrlKey: true })],
  ["F5", press("F5", "F5")],
  ["Ctrl+Shift+R", press("R", "KeyR", { ctrlKey: true, shiftKey: true })],
  ["Ctrl+F5", press("F5", "F5", { ctrlKey: true })],
  ["Shift+F5", press("F5", "F5", { shiftKey: true })],
  ["Ctrl+=", press("=", "Equal", { ctrlKey: true })],
  ["Ctrl++", press("+", "Equal", { ctrlKey: true, shiftKey: true })],
  ["Ctrl+-", press("-", "Minus", { ctrlKey: true })],
  ["Ctrl+0", press("0", "Digit0", { ctrlKey: true })],
  ["Alt+ArrowLeft", press("ArrowLeft", "ArrowLeft", { altKey: true })],
  ["Alt+ArrowRight", press("ArrowRight", "ArrowRight", { altKey: true })],
  ["Ctrl+Shift+C", press("C", "KeyC", { ctrlKey: true, shiftKey: true })],
  ["Ctrl+U", press("u", "KeyU", { ctrlKey: true })],
]);

/**
 * The reload keys, which a development page keeps.
 */
const RELOAD = ["Ctrl+R", "F5", "Ctrl+Shift+R", "Ctrl+F5", "Shift+F5"];

Deno.test("browser keys: every webview key is taken back, as a US keyboard sends it", () => {
  assertEquals([...US_PRESSES.keys()].sort(), [...WEBVIEW_KEYS].sort(), "a press for every key");
  for (const [chord, each] of US_PRESSES) {
    assertEquals(takesBack(each, false), true, chord);
  }
});

Deno.test("browser keys: a development page keeps the reload keys and nothing else", () => {
  for (const [chord, each] of US_PRESSES) {
    assertEquals(takesBack(each, true), !RELOAD.includes(chord), chord);
  }
});

Deno.test("browser keys: other layouts, the number pad and a held key are taken back too", () => {
  // AZERTY types "à" on the 0 key and "=" on its own key; the page zoom keys still match.
  assertEquals(takesBack(press("à", "Digit0", { ctrlKey: true }), false), true);
  assertEquals(takesBack(press("=", "Slash", { ctrlKey: true }), false), true);
  // A Russian layout types "к" on R: Ctrl+R by its place still reloads in the webview.
  assertEquals(takesBack(press("к", "KeyR", { ctrlKey: true }), false), true);
  assertEquals(takesBack(press("+", "NumpadAdd", { ctrlKey: true }), false), true);
  assertEquals(takesBack(press("-", "NumpadSubtract", { ctrlKey: true }), false), true);
  assertEquals(takesBack(press("0", "Numpad0", { ctrlKey: true }), false), true);
  assertEquals(takesBack(press("F5", "F5", { repeat: true }), false), true, "held F5");
});

Deno.test("browser keys: an input method, AltGr and ordinary typing are left to the page", () => {
  const composing = { isComposing: true, ctrlKey: true };
  assertEquals(takesBack(press("p", "KeyP", composing), false), false, "composing");
  assertEquals(takesBack(press("Process", "KeyP", { ctrlKey: true }), false), false);
  // AltGr, which Windows sends as Ctrl and Alt: "}" on a German 0 key, "=" read as AltGr.
  assertEquals(takesBack(press("}", "Digit0", { ctrlKey: true, altKey: true }), false), false);
  assertEquals(takesBack(press("=", "Equal", { ctrlKey: true, altGraph: true }), false), false);
  for (const each of [press("p", "KeyP"), press("r", "KeyR"), press("=", "Equal")]) {
    assertEquals(takesBack(each, false), false, `${each.key} alone is typing`);
  }
  // Keys the board binds that are not the webview's, and the developer tools, which no page
  // handler can stop, are not the guard's.
  for (const each of ["s", "z", "k", "o"]) {
    assertEquals(
      takesBack(press(each, `Key${each.toUpperCase()}`, { ctrlKey: true }), false),
      false,
    );
  }
  assertEquals(takesBack(press("F12", "F12"), false), false);
  assertEquals(takesBack(press("F1", "F1"), false), false);
  assertEquals(takesBack(press("F4", "F4", { altKey: true }), false), false, "Alt+F4 closes");
  // The Win key with R is Windows' Run box, never the webview's reload.
  assertEquals(takesBack(press("r", "KeyR", { metaKey: true }), false), false);
});

Deno.test("browser keys: hostile presses and events of the wrong shape take nothing back", () => {
  for (const key of [...PROTOTYPE_WORDS, "", "Dead", "Unidentified", "\u0000", "F5F5", "Ctrl+R"]) {
    assertEquals(takesBack(press(key, "", { ctrlKey: true }), false), false, JSON.stringify(key));
  }
  // Look-alike characters: a Cyrillic "р", which looks like p, sits on the H key, so it is not
  // print; a full-width "＝" on no key is nothing.
  assertEquals(takesBack(press("р", "KeyH", { ctrlKey: true }), false), false);
  assertEquals(takesBack(press("＝", "", { ctrlKey: true }), false), false);
  for (const event of [null, undefined, 5, "F5", {}, { key: 5 }, { key: "F5", ctrlKey: "yes" }]) {
    // Read as the page reads it: a field that is not text reads as none.
    const read = readPress(event);
    const expected = typeof event === "object" && event !== null && "key" in event &&
      event.key === "F5";
    assertEquals(takesBack(read, false), expected, JSON.stringify(event));
  }
});

/**
 * A stand-in for the page's elements, as `takesText` reads them.
 */
class FakeElement {}
class FakeHtmlElement extends FakeElement {
  isContentEditable = false;
}
class FakeInput extends FakeHtmlElement {
  type = "text";
}
class FakeTextArea extends FakeHtmlElement {}
class FakeSelect extends FakeHtmlElement {}

/**
 * The page's element classes, and the stand-ins put in their place.
 */
const FAKES: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ["Element", FakeElement],
  ["HTMLElement", FakeHtmlElement],
  ["HTMLInputElement", FakeInput],
  ["HTMLTextAreaElement", FakeTextArea],
  ["HTMLSelectElement", FakeSelect],
]);

/**
 * Runs `check` with the stand-ins in place of the page's element classes.
 */
function withElements(check: () => void): void {
  const had = new Map([...FAKES.keys()].map((name) => [name, Reflect.get(globalThis, name)]));
  for (const [name, fake] of FAKES) Reflect.set(globalThis, name, fake);
  try {
    check();
  } finally {
    for (const [name, value] of had) {
      if (value === undefined) Reflect.deleteProperty(globalThis, name);
      else Reflect.set(globalThis, name, value);
    }
  }
}

Deno.test("browser keys: a text field or an editor keeps the browser's menu, nothing else does", () => {
  withElements(() => {
    const editor = new FakeHtmlElement();
    editor.isContentEditable = true;
    const checkbox = new FakeInput();
    checkbox.type = "checkbox";
    assertEquals(keepsMenu(new FakeInput()), true, "a text field");
    assertEquals(keepsMenu(new FakeTextArea()), true, "a text area");
    assertEquals(keepsMenu(new FakeSelect()), true, "a list box");
    assertEquals(keepsMenu(editor), true, "an editor");
    assertEquals(keepsMenu(checkbox), false, "a check box is pressed, not typed into");
    assertEquals(keepsMenu(new FakeHtmlElement()), false, "empty space");
    assertEquals(keepsMenu(new FakeElement()), false, "a drawing");
  });
  for (const target of [null, undefined, {}, "input", { isContentEditable: true }]) {
    assertEquals(keepsMenu(target), false, JSON.stringify(target));
  }
});

Deno.test("browser keys: a development page is the one with the development meta element", () => {
  const asked: string[] = [];
  const page = (found: boolean) => ({
    querySelector: (selectors: string) => {
      asked.push(selectors);
      return found ? {} : null;
    },
  });
  assertEquals(developmentPage(page(true)), true);
  assertEquals(developmentPage(page(false)), false);
  assertEquals(asked, ['meta[name="notorious-development"]', 'meta[name="notorious-development"]']);
});

/**
 * One listener a stand-in target heard added.
 */
interface Heard {
  readonly type: string;
  readonly listener: (event: Event) => void;
  readonly options: AddEventListenerOptions | boolean | undefined;
}

/**
 * A stand-in for the window or the document that records its listeners.
 */
function recordingTarget(): GuardTarget & { readonly heard: Heard[] } {
  const heard: Heard[] = [];
  return {
    heard,
    addEventListener: (type, listener, options) => void heard.push({ type, listener, options }),
  };
}

/**
 * An event with `fields`, recording whether its default was prevented.
 */
function event(fields: Record<string, unknown>): Event & { readonly prevented: () => boolean } {
  let prevented = false;
  const made = new Event("stand-in", { cancelable: true });
  Object.defineProperty(made, "preventDefault", { value: () => (prevented = true) });
  for (const [name, value] of Object.entries(fields)) {
    Object.defineProperty(made, name, { value });
  }
  return Object.assign(made, { prevented: () => prevented });
}

/**
 * Installs the guard on two stand-ins and answers each listener by its type.
 */
function installed(development: boolean): Map<string, Heard> {
  const page = recordingTarget();
  const window = recordingTarget();
  listenForBrowserKeys(development, page, window);
  assertEquals(page.heard.map((each) => each.type), ["keydown"]);
  assertEquals(window.heard.map((each) => each.type), ["wheel", "contextmenu"]);
  return new Map([...page.heard, ...window.heard].map((each) => [each.type, each]));
}

Deno.test("browser keys: the guard listens where it must, and prevents only what it takes", () => {
  const heard = installed(false);
  // The keys on the document in the capture phase, after the window's dispatcher; the wheel
  // in the capture phase and not passive, so it may be prevented; the right-click bubbling,
  // after the page's own menus.
  assertEquals(heard.get("keydown")?.options, true);
  assertEquals(heard.get("wheel")?.options, { capture: true, passive: false });
  assertEquals(heard.get("contextmenu")?.options, undefined);
  const fire = (type: string, fields: Record<string, unknown>) => {
    const made = event(fields);
    heard.get(type)?.listener(made);
    return made.prevented();
  };
  // F5 on Home, Ctrl+P in Settings, Ctrl+= in a dialog: the target does not matter.
  assertEquals(fire("keydown", { key: "F5", code: "F5" }), true);
  assertEquals(fire("keydown", { key: "p", code: "KeyP", ctrlKey: true }), true);
  assertEquals(fire("keydown", { key: "=", code: "Equal", ctrlKey: true }), true);
  assertEquals(fire("keydown", { key: "a", code: "KeyA" }), false);
  assertEquals(
    fire("keydown", { key: "p", code: "KeyP", ctrlKey: true, isComposing: true }),
    false,
  );
  assertEquals(fire("wheel", { ctrlKey: true, deltaY: -100 }), true, "Ctrl wheel");
  assertEquals(fire("wheel", { deltaY: -100 }), false, "a scroll scrolls");
  assertEquals(fire("wheel", { ctrlKey: "true" }), false, "a field of the wrong type");
  assertEquals(fire("contextmenu", { target: null }), true, "empty space");
});

Deno.test("browser keys: a development page keeps reload and the browser's menu", () => {
  const heard = installed(true);
  const fire = (type: string, fields: Record<string, unknown>) => {
    const made = event(fields);
    heard.get(type)?.listener(made);
    return made.prevented();
  };
  assertEquals(fire("keydown", { key: "F5", code: "F5" }), false);
  assertEquals(fire("keydown", { key: "r", code: "KeyR", ctrlKey: true }), false);
  assertEquals(fire("keydown", { key: "p", code: "KeyP", ctrlKey: true }), true, "print still");
  assertEquals(fire("wheel", { ctrlKey: true }), true, "page zoom still");
  assertEquals(fire("contextmenu", { target: null }), false);
});
