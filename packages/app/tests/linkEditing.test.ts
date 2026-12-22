/**
 * @module
 * Links in the inline editors (#170, ADR-0121): the run Ctrl+K works on, setting, changing and
 * taking away a link over it as one undo step, an address typed at a caret, links made by a typed
 * space or a paste, and a web address pasted over selected text linking it; then the link field
 * itself, which reads what was typed through the link rule and refuses the rest by name.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { EditorState, type Transaction } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import type { TextMark } from "@notorious/model/blocks";
import { LINK_REFUSAL, MAX_LINK } from "@notorious/protocol";
import { markExtensions, marksOf } from "../src/editing/markField.ts";
import {
  addressIn,
  anchorOf,
  type LinkAnchor,
  type LinkChange,
  linkChange,
  linkExtensions,
  linkTargetField,
  linkTargetOf,
  targetLink,
} from "../src/editing/linkEditing.ts";
import { type LinkFieldEdit, LinkFields, PAGE_CLIPBOARD_TEXT } from "../src/editing/linkFields.ts";

/**
 * An editor state holding `text` with `marks`, a history, the mark field and the link extensions,
 * with `anchor` up to `head` selected.
 */
function stateOf(
  text: string,
  marks: readonly TextMark[] = [],
  anchor = 0,
  head = anchor,
): EditorState {
  const extensions = [history(), markExtensions(marks), linkExtensions()];
  return EditorState.create({ doc: text, selection: { anchor, head }, extensions });
}

/**
 * `state` after `change`.
 */
function after(state: EditorState, change: LinkChange): EditorState {
  return state.update(change).state;
}

/**
 * `state` after typing `insert` at its caret, as a keystroke does.
 */
function typed(state: EditorState, insert: string): EditorState {
  const at = state.selection.main.head;
  return after(state, {
    changes: { from: at, to: state.selection.main.to, insert },
    selection: { anchor: at + insert.length },
    userEvent: "input.type",
  });
}

/**
 * `state` after pasting `text` over its selection, as CodeMirror pastes.
 */
function pasted(state: EditorState, text: string): EditorState {
  const { from, to } = state.selection.main;
  return after(state, {
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    userEvent: "input.paste",
  });
}

/**
 * `state` after one Ctrl+Z in the editor.
 */
function undone(state: EditorState): EditorState {
  let next = state;
  undo({ state, dispatch: (transaction: Transaction) => void (next = transaction.state) });
  return next;
}

/**
 * The link runs of a state.
 */
function links(state: EditorState): TextMark[] {
  return marksOf(state).filter((mark) => mark.mark === "link");
}

/**
 * `state` with the link field opened on it and `url` entered (null takes the link away).
 */
function linked(state: EditorState, url: string | null): EditorState {
  const held = after(state, { effects: targetLink.of(linkTargetOf(state)) });
  const change = linkChange(held, url);
  return change === null ? held : after(held, change);
}

const LINK: TextMark = { from: 6, to: 11, mark: "link", value: "https://a.example" };

Deno.test("link target: the selection, the link the caret is in, or the caret", () => {
  assertEquals(linkTargetOf(stateOf("hello world", [], 0, 5)), { from: 0, to: 5, value: null });
  assertEquals(linkTargetOf(stateOf("hello world", [LINK], 7, 9)), {
    from: 7,
    to: 9,
    value: "https://a.example",
  });
  assertEquals(linkTargetOf(stateOf("hello world", [LINK], 8)), {
    from: 6,
    to: 11,
    value: "https://a.example",
  });
  assertEquals(linkTargetOf(stateOf("hello world", [LINK], 2)), { from: 2, to: 2, value: null });
  // A selection reaching past the link is a new run, with no address yet.
  assertEquals(linkTargetOf(stateOf("hello world", [LINK], 2, 9)).value, null);
});

Deno.test("link field: Enter over selected text links it, as one undo step", () => {
  const state = linked(stateOf("hello notorious", [], 6, 15), "https://example.com");
  assertEquals(links(state), [{ from: 6, to: 15, mark: "link", value: "https://example.com" }]);
  assertEquals(state.doc.toString(), "hello notorious");
  assertEquals(state.field(linkTargetField), null);
  assertEquals(links(undone(state)), []);
});

Deno.test("link field: with the caret in a link, the whole link changes or goes", () => {
  const changed = linked(stateOf("hello world", [LINK], 8), "https://b.example");
  assertEquals(links(changed), [{ ...LINK, value: "https://b.example" }]);
  const removed = linked(stateOf("hello world", [LINK], 8), null);
  assertEquals(links(removed), []);
  assertEquals(links(undone(removed)), [LINK]);
});

Deno.test("link field: at a caret with no link, the address is typed there, linked", () => {
  const state = linked(stateOf("see ", [], 4), "https://example.com");
  assertEquals(state.doc.toString(), "see https://example.com");
  assertEquals(links(state), [{ from: 4, to: 23, mark: "link", value: "https://example.com" }]);
  assertEquals(state.selection.main.head, 23);
  // One Ctrl+Z takes the address and its link away together.
  const back = undone(state);
  assertEquals(back.doc.toString(), "see ");
  assertEquals(marksOf(back), []);
  // An empty field at a caret changes nothing.
  assertEquals(linked(stateOf("see ", [], 4), null).doc.toString(), "see ");
});

Deno.test("link field: undo of a link typed in keeps the marks around it as they were", () => {
  const bold: TextMark = { from: 0, to: 3, mark: "bold" };
  const state = linked(stateOf("see more", [bold], 4), "https://x.y");
  assertEquals(marksOf(undone(state)), [bold]);
});

Deno.test("link field: the run follows typing before it while the field is open", () => {
  const held = after(stateOf("hello world", [], 6, 11), {
    effects: targetLink.of({ from: 6, to: 11, value: null }),
  });
  const moved = after(held, { changes: { from: 0, insert: ">> " }, userEvent: "input.type" });
  assertEquals(moved.field(linkTargetField), { from: 9, to: 14, value: null });
  const change = linkChange(moved, "https://x.y");
  assert(change !== null);
  assertEquals(links(after(moved, change)), [{
    from: 9,
    to: 14,
    mark: "link",
    value: "https://x.y",
  }]);
  // The run's text deleted meanwhile leaves a caret, where the address is typed.
  const gone = after(held, { changes: { from: 6, to: 11 }, userEvent: "delete" });
  assertEquals(gone.field(linkTargetField), { from: 6, to: 6, value: null });
});

Deno.test("autolink: a web address followed by a space becomes a link", () => {
  const state = typed(typed(stateOf("see ", [], 4), "https://notorious.app/docs"), " ");
  assertEquals(links(state), [
    { from: 4, to: 30, mark: "link", value: "https://notorious.app/docs" },
  ]);
  const www = typed(typed(stateOf(""), "www.example.com"), " ");
  assertEquals(links(www)[0]?.value, "https://www.example.com");
  const mail = typed(typed(stateOf(""), "mailto:sam@example.com"), "\n");
  assertEquals(links(mail)[0]?.value, "mailto:sam@example.com");
});

Deno.test("autolink: sentence punctuation after an address stays text", () => {
  const dot = typed(typed(stateOf(""), "https://x.y/a."), " ");
  assertEquals(links(dot), [{ from: 0, to: 13, mark: "link", value: "https://x.y/a" }]);
  const bracket = typed(typed(stateOf(""), "(https://x.y/a)"), " ");
  assertEquals(links(bracket), [{ from: 1, to: 14, mark: "link", value: "https://x.y/a" }]);
  const wiki = typed(typed(stateOf(""), "https://x.y/a_(b)"), " ");
  assertEquals(links(wiki)[0]?.value, "https://x.y/a_(b)");
});

Deno.test("autolink: words that are not web addresses stay text", () => {
  for (const word of ["example.com", "e.g.", "file.txt", "javascript:alert(1)", "C:\\a.exe"]) {
    assertEquals(links(typed(typed(stateOf(""), word), " ")), [], word);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(links(typed(typed(stateOf(""), word), " ")), [], word);
  }
  // A link already there is left as it is.
  const kept: TextMark = { from: 0, to: 11, mark: "link", value: "https://other.example" };
  const state = typed(stateOf("https://x.y", [kept], 11), " ");
  assertEquals(links(state), [kept]);
});

Deno.test("autolink: hostile: a huge run with no space is passed over at once", () => {
  const huge = `https://${"a".repeat(MAX_LINK * 400)}`;
  const started = performance.now();
  const state = typed(stateOf(huge, [], huge.length), " ");
  assertFasterThan(performance.now() - started, 50, "the space is typed quickly");
  assertEquals(links(state), []);
  assertEquals(addressIn(huge), null);
});

Deno.test("paste: a web address over selected text links the text", () => {
  const state = pasted(stateOf("read the docs", [], 9, 13), "https://notorious.app/docs");
  assertEquals(state.doc.toString(), "read the docs");
  assertEquals(links(state), [
    { from: 9, to: 13, mark: "link", value: "https://notorious.app/docs" },
  ]);
  assertEquals(links(undone(state)), []);
});

Deno.test("paste: anything else over a selection replaces it as text", () => {
  for (const text of ["javascript:alert(1)", "two words", "example.com", "https://x.y and more"]) {
    const state = pasted(stateOf("read the docs", [], 9, 13), text);
    assertEquals(state.doc.toString(), `read the ${text}`, text);
  }
  // A pasted text with an address and a space after it links the address.
  const state = pasted(stateOf("", [], 0), "visit https://a.example today");
  assertEquals(links(state), [{ from: 6, to: 23, mark: "link", value: "https://a.example" }]);
});

Deno.test("anchorOf: the run from its first character's top to its last one's bottom", () => {
  const view = {
    "coordsAtPos": (at: number) => ({
      left: at * 10,
      right: at * 10 + 1,
      top: at,
      bottom: at + 20,
    }),
  };
  assertEquals(anchorOf(view, 2, 5), { x: 20, y: 2, width: 31, height: 23 });
  assertEquals(anchorOf({ coordsAtPos: () => null }, 0, 1), null);
});

/**
 * A fake edit the link field talks to, recording what it was asked.
 */
function fakeEdit(value: string | null = null, takes = true) {
  const asked: (string | null)[] = [];
  let closed = 0;
  const anchor: LinkAnchor = { x: 10, y: 20, width: 30, height: 18 };
  const edit: LinkFieldEdit = {
    openLink: (shown) => {
      if (takes) shown(anchor, value);
      return takes;
    },
    applyLink: (url) => void asked.push(url),
    closeLink: () => void (closed += 1),
  };
  return { edit, asked, closed: () => closed };
}

Deno.test("link fields: Enter sets the address the rule reads, and closes", () => {
  const { edit, asked } = fakeEdit();
  const fields = new LinkFields(() => edit, () => Promise.resolve(null));
  assert(fields.open());
  assertEquals(fields.current()?.value, null);
  fields.apply("  example.com  ");
  assertEquals(asked, ["https://example.com"]);
  assertEquals(fields.current(), null);
});

Deno.test("link fields: a refused address stays in the field with the reason", () => {
  const { edit, asked } = fakeEdit();
  const fields = new LinkFields(() => edit, () => Promise.resolve(null));
  fields.open();
  for (const text of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "file:///C:/", "data:,x"]) {
    fields.apply(text);
    assertEquals(fields.current()?.refusal, LINK_REFUSAL, text);
  }
  fields.apply("https://x.y/\u202Egpj.exe");
  assertEquals(fields.current()?.refusal, "A link cannot hold control or direction characters");
  fields.apply(`https://x.y/${"a".repeat(MAX_LINK)}`);
  assert(fields.current()?.refusal !== null);
  assertEquals(asked, []);
});

Deno.test("link fields: empty takes the link away; Remove and Escape close it", () => {
  const remover = fakeEdit("https://a.example");
  const fields = new LinkFields(() => remover.edit, () => Promise.resolve(null));
  fields.open();
  assertEquals(fields.current()?.value, "https://a.example");
  fields.apply("   ");
  fields.open();
  fields.remove();
  assertEquals(remover.asked, [null, null]);
  fields.open();
  fields.cancel();
  assertEquals(remover.closed(), 1);
  assertEquals(fields.current(), null);
});

Deno.test("link fields: each opening is new, and a field that takes no links opens none", () => {
  const { edit } = fakeEdit();
  const fields = new LinkFields(() => edit, () => Promise.resolve(null));
  fields.open();
  const first = fields.current()?.id;
  fields.cancel();
  fields.open();
  assert(fields.current()?.id !== first);
  const none = new LinkFields(() => fakeEdit(null, false).edit);
  assertEquals(none.open(), false);
  assertEquals(new LinkFields(() => null).open(), false);
});

/**
 * Waits for the clipboard's answer to reach the field.
 */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("link fields: the clipboard's web address is offered, and nothing else", async () => {
  const offers: [string | null, string | null][] = [
    ["https://notorious.app", "https://notorious.app"],
    ["notorious.app", "https://notorious.app"],
    ["javascript:alert(1)", null],
    ["two words", null],
    [null, null],
  ];
  for (const [clipboard, offered] of offers) {
    const { edit } = fakeEdit();
    const fields = new LinkFields(() => edit, () => Promise.resolve(clipboard));
    fields.open();
    await settled();
    assertEquals(fields.current()?.offered ?? null, offered, String(clipboard));
  }
  // A run with a link keeps its own address, and a clipboard that fails offers nothing.
  const owner = fakeEdit("https://a.example").edit;
  const own = new LinkFields(
    () => owner,
    () => Promise.resolve("https://b.example"),
  );
  own.open();
  await settled();
  assertEquals(own.current()?.offered, null);
  const denied = fakeEdit().edit;
  const failing = new LinkFields(
    () => denied,
    () => Promise.reject(new DOMException("denied", "NotAllowedError")),
  );
  failing.open();
  await settled();
  assertEquals(failing.current()?.offered, null);
});

Deno.test("link fields: the field closes when its edit ends, telling the edit nothing", () => {
  let open: LinkFieldEdit | null = fakeEdit().edit;
  const fields = new LinkFields(() => open, () => Promise.resolve(null));
  fields.open();
  open = null;
  fields.follow();
  assertEquals(fields.current(), null);
  // Enter after the edit ended sets nothing.
  fields.apply("https://x.y");
});

/**
 * Runs `body` with the page's clipboard reading as `readText` does, or with no clipboard for
 * undefined, and puts the page's own back after.
 */
async function withClipboard(
  readText: (() => Promise<string>) | undefined,
  body: () => Promise<void>,
): Promise<void> {
  const own = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    value: readText === undefined ? undefined : { readText },
    configurable: true,
  });
  try {
    await body();
  } finally {
    if (own === undefined) Reflect.deleteProperty(navigator, "clipboard");
    else Object.defineProperty(navigator, "clipboard", own);
  }
}

Deno.test("page clipboard text: the clipboard's text, or null where it is refused or missing", async () => {
  await withClipboard(() => Promise.resolve("https://a.example"), async () => {
    assertEquals(await PAGE_CLIPBOARD_TEXT(), "https://a.example");
  });
  await withClipboard(
    () => Promise.reject(new DOMException("not allowed", "NotAllowedError")),
    async () => assertEquals(await PAGE_CLIPBOARD_TEXT(), null),
  );
  await withClipboard(undefined, async () => assertEquals(await PAGE_CLIPBOARD_TEXT(), null));
});

Deno.test("hostile: page clipboard text throws on a failure that is not the clipboard refusing", async () => {
  await withClipboard(() => Promise.reject(new RangeError("a fault of the page")), async () => {
    await assertRejects(() => PAGE_CLIPBOARD_TEXT(), RangeError, "a fault of the page");
  });
});
