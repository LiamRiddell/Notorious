/**
 * @module
 * Every window-level key listener in the app ignores a press that came out of a tool's shadow root
 * and reads where the press started, never the host the window sees (ADR-0566 addendum, #3289). One
 * test for each listener: the same press does its job from the page and does nothing from a shadow
 * root, and a hostile composed path never crashes it.
 */
import { assert, assertEquals } from "@std/assert";
import { listenForPaletteKey } from "../src/keyboard/paletteKeys.ts";
import { listenForSettingsEscape, listenForSettingsKey } from "../src/keyboard/settingsKeys.ts";
import { listenForNavKeys } from "../src/keyboard/navKeys.ts";
import type { NavActions } from "../src/navigation.ts";
import { cropKeyListener } from "../src/cropMode.tsx";
import { dropperKeyListener } from "../src/eyedropper.tsx";
import { drawAreaKeyListener } from "../src/drawAreaMode.tsx";
import { listEscapeListener } from "../src/openSelect.tsx";
import { findFieldListener } from "../src/settingsFind.tsx";
import { playerEscapeListener } from "../src/embedLayer.tsx";

class FakeShadowRoot extends EventTarget {}

/**
 * Runs `check` with a stand-in for the page's `ShadowRoot` class, so the rule can tell a foreign
 * press apart in a runtime that has no DOM.
 */
function withShadowRoot<T>(check: () => T): T {
  const stand: Record<string, unknown> = {
    ShadowRoot: FakeShadowRoot,
    Node: EventTarget,
    HTMLButtonElement: FakeShadowRoot,
    Element: FakeShadowRoot,
  };
  const had = new Map(Object.keys(stand).map((name) => [name, Reflect.get(globalThis, name)]));
  for (const [name, value] of Object.entries(stand)) Reflect.set(globalThis, name, value);
  try {
    return check();
  } finally {
    for (const [name, value] of had) {
      if (value === undefined) Reflect.deleteProperty(globalThis, name);
      else Reflect.set(globalThis, name, value);
    }
  }
}

/**
 * What a test says about a key press: the key, its modifiers and whether it came out of a shadow
 * root.
 */
interface Press {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly foreign?: boolean;
  readonly hostile?: boolean;
}

/**
 * A cancelable key event of `press`, with a composed path that crosses a shadow root when the press
 * is foreign, and its default and propagation recorded.
 */
function keyEvent(press: Press): KeyboardEvent {
  const event = new Event("keydown", { cancelable: true });
  const parts: Record<string, unknown> = {
    key: press.key,
    code: "",
    ctrlKey: press.ctrlKey ?? false,
    metaKey: false,
    altKey: false,
    shiftKey: press.shiftKey ?? false,
    isComposing: false,
    repeat: false,
    composedPath: () => {
      if (press.hostile === true) throw new TypeError("revoked");
      return press.foreign === true ? [new EventTarget(), new FakeShadowRoot()] : [];
    },
  };
  for (const [name, value] of Object.entries(parts)) {
    Object.defineProperty(event, name, { value });
  }
  if (!isKeyEvent(event)) throw new TypeError("a key event was expected");
  return event;
}

/**
 * Whether `event` stands in for a keyboard event: this runtime has no such class, so the test's
 * event carries the fields the listeners read.
 */
function isKeyEvent(event: Event): event is KeyboardEvent {
  return Reflect.has(event, "key") && Reflect.has(event, "composedPath");
}

/**
 * Sends `press` to the window and answers whether a listener took it.
 */
function sendToWindow(press: Press): boolean {
  const event = keyEvent(press);
  dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * Passes `press` to `listener` and answers whether the listener took it.
 */
function sendToListener(listener: (event: KeyboardEvent) => void, press: Press): boolean {
  const event = keyEvent(press);
  listener(event);
  return event.defaultPrevented;
}

Deno.test("palette key: Ctrl+/ from the page opens it, from a shadow root it does nothing", () => {
  withShadowRoot(() => {
    let opened = 0;
    const stop = listenForPaletteKey(() => opened++);
    assertEquals(sendToWindow({ key: "/", ctrlKey: true, foreign: true }), false);
    assertEquals(opened, 0);
    assertEquals(sendToWindow({ key: "/", ctrlKey: true }), true);
    assertEquals(opened, 1);
    stop();
  });
});

Deno.test("settings keys: Ctrl+, and Escape from the page work, from a shadow root nothing", () => {
  withShadowRoot(() => {
    let opened = 0;
    let left = 0;
    const stopOpen = listenForSettingsKey(() => opened++);
    const stopEscape = listenForSettingsEscape(() => left++);
    assertEquals(sendToWindow({ key: ",", ctrlKey: true, foreign: true }), false);
    assertEquals(sendToWindow({ key: "Escape", foreign: true }), false);
    assertEquals([opened, left], [0, 0]);
    assertEquals(sendToWindow({ key: ",", ctrlKey: true }), true);
    assertEquals(sendToWindow({ key: "Escape" }), true);
    assertEquals([opened, left], [1, 1]);
    stopOpen();
    stopEscape();
  });
});

Deno.test("navigation keys: a chord from a shadow root runs nothing", () => {
  withShadowRoot(() => {
    const ran: string[] = [];
    const actions: NavActions = {
      go: () => ran.push("go"),
      switch: () => Promise.resolve(),
      open: () => ran.push("open"),
      panel: () => ran.push("panel"),
      newBoard: () => Promise.resolve(void ran.push("newBoard")),
      newProject: () => ran.push("newProject"),
      newVault: () => ran.push("newVault"),
      openVault: () => ran.push("openVault"),
      newWindow: () => Promise.resolve(void ran.push("newWindow")),
    };
    const stop = listenForNavKeys(actions);
    assertEquals(sendToWindow({ key: "B", ctrlKey: true, shiftKey: true, foreign: true }), false);
    assertEquals(ran, []);
    assertEquals(sendToWindow({ key: "B", ctrlKey: true, shiftKey: true }), true);
    assertEquals(ran, ["panel"]);
    stop();
  });
});

Deno.test("crop mode keys: Enter and Escape from a shadow root do not end the crop", () => {
  withShadowRoot(() => {
    const calls: string[] = [];
    const listener = cropKeyListener({ current: null }, {
      done: { current: () => calls.push("done") },
      cancel: { current: () => calls.push("cancel") },
      nudge: { current: () => calls.push("nudge") },
    });
    assertEquals(sendToListener(listener, { key: "Enter", foreign: true }), false);
    assertEquals(sendToListener(listener, { key: "Escape", foreign: true }), false);
    assertEquals(sendToListener(listener, { key: "ArrowLeft", foreign: true }), false);
    assertEquals(calls, []);
    assertEquals(sendToListener(listener, { key: "Enter" }), true);
    assertEquals(sendToListener(listener, { key: "Escape" }), true);
    assertEquals(calls, ["done", "cancel"]);
  });
});

Deno.test("eyedropper key: Tab from a shadow root does not cycle the loupe", () => {
  withShadowRoot(() => {
    let cycled = 0;
    const listener = dropperKeyListener(() => cycled++);
    assertEquals(sendToListener(listener, { key: "Tab", foreign: true }), false);
    assertEquals(cycled, 0);
    assertEquals(sendToListener(listener, { key: "Tab" }), true);
    assertEquals(cycled, 1);
    assertEquals(sendToListener(listener, { key: "a" }), false);
  });
});

Deno.test("draw area keys: Enter and Escape from a shadow root do nothing", () => {
  withShadowRoot(() => {
    const now = {
      current: {
        area: null,
        camera: { x: 0, y: 0, zoom: 1 },
        view: { w: 800, h: 600 },
        needArea: () => {},
      },
    };
    const listener = drawAreaKeyListener({ current: null }, now);
    assertEquals(sendToListener(listener, { key: "Enter", foreign: true }), false);
    assertEquals(sendToListener(listener, { key: "Escape", foreign: true }), false);
    assertEquals(sendToListener(listener, { key: "ArrowUp", foreign: true }), false);
  });
});

Deno.test("open list Escape: a shadow root press leaves the list and the dialog alone", () => {
  withShadowRoot(() => {
    let closed = 0;
    const listener = listEscapeListener(() => closed++);
    assertEquals(sendToListener(listener, { key: "Escape", foreign: true }), false);
    assertEquals(closed, 0);
    assertEquals(sendToListener(listener, { key: "Escape" }), true);
    assertEquals(closed, 1);
  });
});

Deno.test("settings find: Ctrl+F from a shadow root does not take the keyboard", () => {
  withShadowRoot(() => {
    let focused = 0;
    const listener = findFieldListener(() => focused++);
    assertEquals(sendToListener(listener, { key: "f", ctrlKey: true, foreign: true }), false);
    assertEquals(focused, 0);
    assertEquals(sendToListener(listener, { key: "F", ctrlKey: true }), true);
    assertEquals(focused, 1);
  });
});

Deno.test("player Escape: a shadow root press leaves an open player alone", () => {
  withShadowRoot(() => {
    let closed = 0;
    const listener = playerEscapeListener(() => closed++);
    listener(keyEvent({ key: "Escape", foreign: true }));
    assertEquals(closed, 0);
    listener(keyEvent({ key: "Escape" }));
    assertEquals(closed, 1);
  });
});

Deno.test("a hostile composed path never crashes a listener and counts as the page", () => {
  withShadowRoot(() => {
    let closed = 0;
    const listener = listEscapeListener(() => closed++);
    assert(sendToListener(listener, { key: "Escape", hostile: true }));
    assertEquals(closed, 1);
  });
});
