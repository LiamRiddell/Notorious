/**
 * @module
 * Tests for the rule that a key press is read from where it started, not from the retargeted
 * `event.target` at the window (ADR-0566's addendum): a textarea inside a tool's shadow root is a
 * text field, an event out of any shadow root is foreign and never the board's, a text widget by
 * role is typed into, and an event with no composed path, or a hostile one, reads as it did.
 */
import "./frameStandIns.ts";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { eventOrigin, foreignEvent } from "../src/keyboard/eventOrigin.ts";
import { boardShortcuts } from "../src/keyboard/boardKeys.ts";
import { readPress } from "../src/keyboard/keyPress.ts";
import { dispatchKey, keyFocus, listenForShortcuts } from "../src/keyboard/shortcutDispatcher.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";
import { handleClipboardEvent } from "../src/clipboardEvents.ts";
import { BoardClipboard } from "../src/boardClipboard.ts";

class FakeElement extends EventTarget {
  roles: string[] = [];
  closest(selector: string): FakeElement | null {
    return this.roles.some((role) => selector.includes(`role='${role}'`)) ? this : null;
  }
}
class FakeHtmlElement extends FakeElement {
  isContentEditable = false;
}
class FakeInput extends FakeHtmlElement {
  type = "text";
}
class FakeTextArea extends FakeHtmlElement {}
class FakeSelect extends FakeHtmlElement {}
class FakeShadowRoot extends EventTarget {}

const FAKES: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ["Element", FakeElement],
  ["HTMLElement", FakeHtmlElement],
  ["HTMLInputElement", FakeInput],
  ["HTMLTextAreaElement", FakeTextArea],
  ["HTMLSelectElement", FakeSelect],
  ["ShadowRoot", FakeShadowRoot],
]);

/**
 * Runs `check` with the stand-ins in place of the page's classes.
 */
function withPage(check: () => void): void {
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

interface FakeKeyEvent {
  type: string;
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  target: EventTarget | null;
  composedPath: (() => EventTarget[]) | undefined;
  getModifierState?: (name: string) => boolean;
  preventDefault(): void;
}

/**
 * An event at the window: its target is the shadow host, its path runs from the inner element.
 */
function windowEvent(
  path: EventTarget[],
  target: EventTarget | null,
  key = "v",
): FakeKeyEvent {
  return {
    type: "keydown",
    key,
    code: "KeyV",
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    target,
    composedPath: () => path,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
}

Deno.test("event origin: the first step of the composed path is where the event started", () => {
  withPage(() => {
    const host = new FakeHtmlElement();
    const inner = new FakeTextArea();
    assertEquals(eventOrigin(windowEvent([inner, new FakeShadowRoot(), host], host)), inner);
    assertEquals(foreignEvent(windowEvent([inner, new FakeShadowRoot(), host], host)), true);
  });
});

Deno.test("event origin: with no composed path the target stands, and nothing is foreign", () => {
  withPage(() => {
    const target = new FakeHtmlElement();
    const bare = { target };
    assertEquals(eventOrigin(bare), target);
    assertEquals(foreignEvent(bare), false);
    assertEquals(eventOrigin({ target, composedPath: () => [] }), target);
    assertEquals(eventOrigin({ target, composedPath: "no" }), target);
    assertEquals(eventOrigin({ target, composedPath: () => "text" }), target);
    assertEquals(eventOrigin({ target, composedPath: () => [{}, 1] }), target);
    assertEquals(foreignEvent({ composedPath: () => null }), false);
  });
});

Deno.test("event origin: hostile events read as no origin and are never foreign", () => {
  const hostile = [null, undefined, 7, "key", {}, { target: "div" }, { target: {} }];
  for (const event of hostile) {
    assertEquals(eventOrigin(event), null, JSON.stringify(event));
    assertEquals(foreignEvent(event), false, JSON.stringify(event));
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(eventOrigin({ [word]: 1, composedPath: word }), null, word);
  }
});

Deno.test("event origin: without ShadowRoot on the page nothing is foreign", () => {
  assertEquals(foreignEvent({ composedPath: () => [new EventTarget()] }), false);
});

Deno.test("text: a role textbox, searchbox or combobox, or what is inside one, is typed into", () => {
  withPage(() => {
    for (const role of ["textbox", "searchbox", "combobox"]) {
      const widget = new FakeHtmlElement();
      widget.roles = [role];
      assertEquals(keyFocus(widget), "text", role);
    }
    const editor = new FakeHtmlElement();
    editor.isContentEditable = true;
    assertEquals(keyFocus(editor), "text", "contenteditable");
    assertEquals(keyFocus(new FakeTextArea()), "text", "textarea");
    assertEquals(keyFocus(new FakeHtmlElement()), "board", "plain element");
    assertEquals(keyFocus(null), "board");
  });
});

/**
 * The shortcut host of a recording board.
 */
function host() {
  const recording = recordingPort({ selection: [] });
  const commands = new PageCommands(recording.port);
  const shortcuts = {
    ...boardShortcuts(recording.port, commands, { singleKeys: () => true, say: () => {} }),
    platform: "windows" as const,
  };
  return { recording, shortcuts };
}

/**
 * Runs the listener against a recording window and answers what it did with one event.
 */
function listen(event: FakeKeyEvent): { prevented: boolean; log: string[] } {
  const { recording, shortcuts } = host();
  let handler: unknown;
  const stop = listenForShortcuts(shortcuts, {
    addEventListener: (type: string, listener: unknown) => {
      if (type === "keydown") handler = listener;
    },
    removeEventListener: () => {},
  });
  if (typeof handler === "function") Reflect.apply(handler, undefined, [event]);
  stop();
  return { prevented: event.defaultPrevented, log: recording.log };
}

Deno.test("dispatcher: a textarea in a shadow root is typed into, never a tool letter", () => {
  withPage(() => {
    const hostElement = new FakeHtmlElement();
    const area = new FakeTextArea();
    const answer = listen(windowEvent([area, new FakeShadowRoot(), hostElement], hostElement));
    assertEquals(answer.prevented, false);
    assertEquals(answer.log, []);
  });
});

Deno.test("dispatcher: the same letter on a board element does run, so the guard is not blanket", () => {
  withPage(() => {
    const board = new FakeHtmlElement();
    const answer = listen(windowEvent([board], board, "f"));
    assertEquals(answer.prevented, true);
    assertEquals(answer.log, ["tool frame"]);
  });
});

Deno.test("dispatcher: Delete, Backspace and Ctrl+Z from a shadow root change nothing", () => {
  withPage(() => {
    const hostElement = new FakeHtmlElement();
    const area = new FakeTextArea();
    for (const key of ["Delete", "Backspace", "z", "a", "Escape"]) {
      for (const ctrlKey of [false, true]) {
        const event = {
          ...windowEvent([area, new FakeShadowRoot(), hostElement], hostElement, key),
          ctrlKey,
        };
        const answer = listen(event);
        assertEquals([key, ctrlKey, answer.prevented, answer.log], [key, ctrlKey, false, []]);
      }
    }
  });
});

Deno.test("dispatcher: a contenteditable or a role textbox out of a shadow host is the editing scope", () => {
  withPage(() => {
    const editor = new FakeHtmlElement();
    editor.isContentEditable = true;
    const widget = new FakeHtmlElement();
    widget.roles = ["textbox"];
    for (const element of [editor, widget]) {
      const { shortcuts } = host();
      const press = readPress({ key: "f", ctrlKey: false, metaKey: false });
      assertEquals(dispatchKey(press, element, shortcuts), "ignored");
    }
  });
});

Deno.test("dispatcher: with no composedPath the retargeted target is read as before", () => {
  withPage(() => {
    const area = new FakeTextArea();
    const event = { ...windowEvent([], area), composedPath: undefined };
    assertEquals(listen(event).log, []);
    const board = new FakeHtmlElement();
    assertEquals(
      listen({ ...windowEvent([], board, "f"), composedPath: undefined }).prevented,
      true,
    );
  });
});

Deno.test("dispatcher: AltGr typing on a board element is still typing, not a chord", () => {
  withPage(() => {
    const board = new FakeHtmlElement();
    const event = {
      ...windowEvent([board], board, "ą"),
      code: "KeyA",
      ctrlKey: true,
      altKey: true,
      getModifierState: (name: string) => name === "AltGraph",
    };
    const answer = listen(event);
    assertEquals(answer.log, []);
  });
});

Deno.test("clipboard: a copy, cut or paste from a shadow root is never the board's", () => {
  withPage(() => {
    const taken: string[] = [];
    const clipboard: BoardClipboard = Object.create(BoardClipboard.prototype);
    for (const method of ["copy", "cut", "paste"]) {
      Reflect.set(clipboard, method, () => (taken.push(method), true));
    }
    Reflect.set(clipboard, "asked", () => true);
    const hostElement = new FakeHtmlElement();
    const inner = new FakeTextArea();
    const event = {
      target: hostElement,
      clipboardData: { getData: () => "", setData: () => {} },
      preventDefault: () => void taken.push("prevented"),
      composedPath: () => [inner, new FakeShadowRoot(), hostElement],
    };
    for (const kind of ["copy", "cut", "paste"] as const) {
      handleClipboardEvent(clipboard, kind, event);
    }
    assertEquals(taken, []);
  });
});

Deno.test("event origin: a closed shadow root's path stops at the host, so it is not foreign", () => {
  withPage(() => {
    const hostElement = new FakeHtmlElement();
    // What a closed root gives a window listener: the host and what is above it, no root, no inner element.
    const closed = { target: hostElement, composedPath: () => [hostElement] };
    assertEquals(eventOrigin(closed), hostElement);
    assertEquals(foreignEvent(closed), false);
  });
});

Deno.test("event origin: a throwing composedPath or getter falls back to the target, no crash", () => {
  withPage(() => {
    const target = new FakeHtmlElement();
    // Each event fails in a different way: a throwing function, a throwing getter, a DOMException.
    const pathThrows = {
      target,
      composedPath: () => {
        throw new TypeError("revoked");
      },
    };
    const getterThrows = {
      target,
      get composedPath(): never {
        throw new TypeError("hostile getter");
      },
    };
    const domThrows = {
      target,
      composedPath: () => {
        throw new DOMException("cross origin", "SecurityError");
      },
    };
    // Reading the origin falls back to the target and never reports a shadow root.
    for (const event of [pathThrows, getterThrows, domThrows]) {
      assertEquals(eventOrigin(event), target);
      assertEquals(foreignEvent(event), false);
    }
    // A target that cannot be read either leaves no origin at all.
    const targetThrows = {
      get target(): never {
        throw new TypeError("hostile target");
      },
    };
    assertEquals(eventOrigin(targetThrows), null);
    assertEquals(foreignEvent(targetThrows), false);
  });
});

Deno.test("event origin: a failure that is not a hostile read is not swallowed", () => {
  // A RangeError is not one the reader expects, so it is thrown on.
  const broken = {
    composedPath: () => {
      throw new RangeError("not ours");
    },
  };
  let thrown: unknown = null;
  try {
    eventOrigin(broken);
  } catch (error) {
    thrown = error;
  }
  assertEquals(thrown instanceof RangeError, true);
});
