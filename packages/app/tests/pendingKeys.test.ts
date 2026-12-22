import { assert, assertEquals, assertFalse } from "@std/assert";
import { EditorState } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { FieldView } from "../src/blocks/shared/contract.ts";
import { MAX_PASTED_HTML } from "@notorious/commands";
import { history, undo } from "@codemirror/commands";
import {
  insertedText,
  keptKey,
  MOST_PENDING_HTML,
  MOST_PENDING_KEYS,
  MOST_PENDING_TEXT,
  PendingKeys,
  type PressedKey,
} from "../src/editing/pendingKeys.ts";

/**
 * A key pressed with `held` modifiers.
 */
function press(key: string, held: Partial<PressedKey> = {}): PressedKey {
  return { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held };
}

/**
 * A field holding `text`, its caret at `caret`, that records the presses sent to its editor.
 */
function field(text: string, caret: number) {
  // The field's text and caret, changed by each dispatch, and the keys its editor was sent.
  let state = EditorState.create({ doc: text, selection: { anchor: caret } });
  const sent: string[] = [];
  const view: FieldView = {
    get state() {
      return state;
    },
    hasFocus: true,
    composing: false,
    dom: {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 1, bottom: 1 }),
      isConnected: true,
    },
    // The editor's element records each press, as CodeMirror's keymap would hear it.
    contentDOM: {
      dispatchEvent: (event: Event) => {
        sent.push(String(Reflect.get(event, "key")));
        return true;
      },
    },
    focus: () => {},
    dispatch: (...changes: TransactionSpec[]) => {
      state = state.update(...changes).state;
    },
    "posAtCoords": () => 0,
    requestMeasure: () => {},
  };
  return { view, sent, text: () => state.doc.toString() };
}

/**
 * Runs `run` with a stand-in for the page's KeyboardEvent, which Deno has not.
 */
function withKeyboardEvents(run: () => void): void {
  const saved = Reflect.get(globalThis, "KeyboardEvent");
  Reflect.set(
    globalThis,
    "KeyboardEvent",
    class extends Event {
      readonly key: string;
      constructor(type: string, initialize: { key?: string } & EventInit = {}) {
        super(type, initialize);
        this.key = initialize.key ?? "";
      }
    },
  );
  try {
    run();
  } finally {
    Reflect.set(globalThis, "KeyboardEvent", saved);
  }
}

Deno.test("pending keys: text, Enter and chords are kept; Escape, F5 and a modifier alone are not", () => {
  for (const key of ["a", " ", "é", "Enter", "Backspace", "Delete", "Tab", "ArrowLeft", "End"]) {
    assert(keptKey(press(key)), key);
  }
  assert(keptKey(press("a", { ctrlKey: true })), "Ctrl+A");
  assert(keptKey(press("b", { metaKey: true })), "Cmd+B");
  for (const key of ["Escape", "F5", "Shift", "Control", "Alt", "Meta", "", "Dead", "Process"]) {
    assertFalse(keptKey(press(key)), key);
  }
  // Alt with a letter types nothing the field takes; a prototype word is no key.
  assertFalse(keptKey(press("a", { altKey: true })));
  for (const word of PROTOTYPE_WORDS) assertFalse(keptKey(press(word)), word);
});

Deno.test("pending keys: played in order, text typed and presses sent to the editor", () => {
  withKeyboardEvents(() => {
    const kept = new PendingKeys();
    const keys = [press("a", { ctrlKey: true }), ..."one two".split("").map((key) => press(key))];
    for (const key of [...keys, press("Enter"), press("t"), press("o")]) assert(kept.add(key));
    const open = field("alpha", 5);
    kept.playInto(open.view);
    // The field's own keymap is what runs Ctrl+A and Enter; the text lands where the caret is.
    assertEquals(open.sent, ["a", "Enter"]);
    assertEquals(open.text(), "alphaone twoto");
    // Played once: the list is empty after.
    kept.playInto(open.view);
    assertEquals(open.sent, ["a", "Enter"]);
  });
});

Deno.test("pending keys: the text before the first press opens a typed edit, the rest plays after", () => {
  withKeyboardEvents(() => {
    const kept = new PendingKeys();
    for (const key of ["h", "i", "Enter", "x"]) kept.add(press(key));
    assertEquals(kept.takeLeadingText(), "hi");
    assertEquals(kept.takeLeadingText(), "", "a press comes next");
    const open = field("", 0);
    kept.playInto(open.view);
    assertEquals([open.sent, open.text()], [["Enter"], "x"]);
  });
});

Deno.test("pending keys: a flood of keys stops at the cap, and a page with no key events sends none", () => {
  const kept = new PendingKeys();
  for (let index = 0; index < MOST_PENDING_KEYS; index++) assert(kept.add(press("a")));
  assertFalse(kept.add(press("a")), "past the cap the key is left to the page");
  const presses = new PendingKeys();
  presses.add(press("Enter"));
  const open = field("x", 1);
  // Deno has no KeyboardEvent: the press is dropped rather than thrown.
  presses.playInto(open.view);
  assertEquals(open.sent, []);
  kept.playInto(open.view);
  assertEquals(open.text().length, 1 + MOST_PENDING_KEYS);
});

/**
 * An input event as the browser raises it, with the fields the page reads.
 */
function input(type: string, fields: Record<string, unknown>): Event {
  return Object.assign(new Event("beforeinput", { cancelable: true }), { inputType: type }, fields);
}

Deno.test("pending keys: text inserted by the browser keeps its place after the key pressed before it", () => {
  withKeyboardEvents(() => {
    // Ctrl+End pressed, then " today" arrives as an input event, before the caret is placed.
    const kept = new PendingKeys();
    assert(kept.add(press("End", { ctrlKey: true })));
    assert(kept.addText(" today"));
    const open = field("Call the plumber", 16);
    kept.playInto(open.view);
    assertEquals(open.sent, ["End"]);
    assertEquals(open.text(), "Call the plumber today");
    // Text in a row with typed keys is one run, in order.
    const run = new PendingKeys();
    run.add(press("a"));
    run.addText("bc");
    run.add(press("d"));
    const empty = field("", 0);
    run.playInto(empty.view);
    assertEquals(empty.text(), "abcd");
  });
});

Deno.test("pending keys: fault: no text, hostile text, a paste past the cap and a full list are refused", () => {
  const kept = new PendingKeys();
  assertFalse(kept.addText(""));
  assertFalse(kept.addText("x".repeat(MOST_PENDING_TEXT + 1)));
  for (const hostile of PROTOTYPE_WORDS) assert(kept.addText(hostile), hostile);
  const full = new PendingKeys();
  for (let count = 0; count < MOST_PENDING_KEYS; count++) {
    full.add(press(count % 2 === 0 ? "a" : "Enter"));
  }
  assertFalse(full.addText("late"));
});

Deno.test("pending keys: only text an input event is about to insert is read, never a composition or a deletion", () => {
  assertEquals(insertedText(input("insertText", { data: " today" })), " today");
  assertEquals(insertedText(input("insertReplacementText", { data: "fix" })), "fix");
  const paste = { getData: (kind: string) => (kind === "text/plain" ? "pasted" : "") };
  assertEquals(insertedText(input("insertFromPaste", { dataTransfer: paste })), "pasted");
  assertEquals(insertedText(input("insertFromPaste", { dataTransfer: null })), null);
  assertEquals(insertedText(input("insertText", { data: null })), null);
  assertEquals(insertedText(input("insertText", { data: "x", isComposing: true })), null);
  for (
    const type of ["insertCompositionText", "deleteContentBackward", "formatBold", "", "__proto__"]
  ) {
    assertEquals(insertedText(input(type, { data: "x" })), null, type);
  }
  assertEquals(insertedText(new Event("beforeinput")), null);
});

/**
 * A field holding `text` with its undo history, whose editor element answers a paste event the way
 * the field's own handler does (`handled`: it prevents the default) or leaves it alone, and keeps
 * the formats each paste event carried.
 */
function pasteField(text: string, handled: boolean) {
  // The field's state, its caret at the end, with the undo history a field has.
  const extensions = [history()];
  let state = EditorState.create({ doc: text, selection: { anchor: text.length }, extensions });
  const events: Record<string, string>[] = [];
  const view: FieldView = {
    get state() {
      return state;
    },
    hasFocus: true,
    composing: false,
    dom: {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 1, bottom: 1 }),
      isConnected: true,
    },
    contentDOM: {
      dispatchEvent: (event: Event) => {
        const data: unknown = Reflect.get(event, "clipboardData");
        const read = data instanceof Object ? Reflect.get(data, "getData") : undefined;
        const get = (format: string): string =>
          typeof read === "function" ? String(Reflect.apply(read, data, [format])) : "";
        events.push({ type: event.type, plain: get("text/plain"), html: get("text/html") });
        return !handled;
      },
    },
    focus: () => {},
    dispatch: (...changes: TransactionSpec[]) => {
      state = state.update(...changes).state;
    },
    "posAtCoords": () => 0,
    requestMeasure: () => {},
  };
  const undone = () => {
    undo({ state, dispatch: (transaction) => void (state = transaction.state) });
    return state.doc.toString();
  };
  return { view, events, text: () => state.doc.toString(), undone };
}

/**
 * Runs `run` with stand-ins for the page's ClipboardEvent and DataTransfer, which Deno has not.
 */
function withClipboardEvents(run: () => void): void {
  // The classes the page has, kept to be put back after the run.
  const saved = ["ClipboardEvent", "DataTransfer"].map((name) =>
    [name, Reflect.get(globalThis, name)] as const
  );
  Reflect.set(
    globalThis,
    "DataTransfer",
    class {
      readonly #formats = new Map<string, string>();
      setData(format: string, value: string): void {
        this.#formats.set(format, value);
      }
      getData(format: string): string {
        return this.#formats.get(format) ?? "";
      }
    },
  );
  Reflect.set(
    globalThis,
    "ClipboardEvent",
    class extends Event {
      readonly clipboardData: unknown;
      constructor(type: string, initialize: { clipboardData?: unknown } & EventInit = {}) {
        super(type, initialize);
        this.clipboardData = initialize.clipboardData;
      }
    },
  );
  try {
    run();
  } finally {
    for (const [name, value] of saved) Reflect.set(globalThis, name, value);
  }
}

Deno.test("pending paste: made in the field as a paste event with both formats, in order with the keys", () => {
  withClipboardEvents(() => {
    const kept = new PendingKeys();
    assert(kept.add(press("a", { ctrlKey: true })));
    assert(kept.addPaste({ plain: "Buy milk", html: "<b>Buy</b> milk" }));
    assert(kept.add(press("!")));
    const open = pasteField("", true);
    withKeyboardEvents(() => kept.playInto(open.view));
    // The field's handler took the paste: nothing is typed over it, the key after it is typed.
    assertEquals(open.events, [
      { type: "keydown", plain: "", html: "" },
      { type: "paste", plain: "Buy milk", html: "<b>Buy</b> milk" },
    ]);
    assertEquals(open.text(), "!");
  });
});

Deno.test("pending paste: a field that leaves the event alone gets the plain text as one change, one undo step", () => {
  withClipboardEvents(() => {
    const kept = new PendingKeys();
    assert(kept.addPaste({ plain: "one\ntwo\nthree", html: "" }));
    const open = pasteField("", false);
    kept.playInto(open.view);
    assertEquals(open.text(), "one\ntwo\nthree");
    assertEquals(open.undone(), "", "one undo takes the whole paste out");
  });
});

Deno.test("pending paste: a page with no clipboard events types the plain text in as one undo step", () => {
  const kept = new PendingKeys();
  assert(kept.addPaste({ plain: "Buy milk", html: "<b>Buy</b> milk" }));
  const open = pasteField("", true);
  kept.playInto(open.view);
  assertEquals(open.events, []);
  assertEquals(open.text(), "Buy milk");
  assertEquals(open.undone(), "");
});

Deno.test("pending paste: replaces what is selected, as a paste does, and is played once", () => {
  withClipboardEvents(() => {
    const kept = new PendingKeys();
    kept.addPaste({ plain: "new", html: "" });
    const open = pasteField("old", false);
    open.view.dispatch({ selection: { anchor: 0, head: 3 } });
    kept.playInto(open.view);
    kept.playInto(open.view);
    assertEquals(open.text(), "new");
  });
});

Deno.test("pending paste: no text, hostile sizes and a full list are refused; prototype names are only text", () => {
  const kept = new PendingKeys();
  assertFalse(kept.addPaste({ plain: "", html: "<b>only markup</b>" }));
  assertFalse(kept.addPaste({ plain: "x".repeat(MOST_PENDING_TEXT + 1), html: "" }));
  assertFalse(kept.addPaste({ plain: "x", html: "x".repeat(MOST_PENDING_HTML + 1) }));
  assertEquals(MOST_PENDING_HTML, MAX_PASTED_HTML);
  for (const word of PROTOTYPE_WORDS) assert(kept.addPaste({ plain: word, html: "" }), word);
  const open = pasteField("", false);
  kept.playInto(open.view);
  assertEquals(open.text(), PROTOTYPE_WORDS.join(""));
  const full = new PendingKeys();
  for (let count = 0; count < MOST_PENDING_KEYS; count++) {
    full.add(press(count % 2 === 0 ? "a" : "Enter"));
  }
  assertFalse(full.addPaste({ plain: "late", html: "" }));
});
