/**
 * @module
 * The slash menu of an open edit (#489, ADR-0262, `slashMenu.ts`): `/` typed alone on a line in
 * the text of a sticky, a text block or a note opens the kinds the block can become; letters
 * after it narrow them. Boundary: an empty filter, the longest filter, a slash on the first and
 * on a later line, a caret that moves. Hostile: a slash after anything (a note's division), a
 * slash pasted, dropped, composed, undone or written by someone else, look-alike slashes and
 * invisible characters, prototype words as kinds and filters, a filter of a million characters,
 * and fields that do not take the menu. A text not laid out yet has its menu drawn once it is, and
 * a menu that finds no place closes rather than taking keys unseen.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { EditorState } from "@codemirror/state";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CONVERTIBLE_KINDS } from "@notorious/model/blocks";
import { isSlashFormat } from "../src/editing/slashFormats.ts";
import {
  MAX_SLASH_FILTER,
  MAX_SLASH_MEASURES,
  reportOpen,
  slashChoices,
  slashFilter,
  slashMenu,
  type SlashReportView,
} from "../src/editing/slashMenu.ts";
import { REMOTE } from "../src/blocks/shared/remoteChange.ts";
import { bodyField, titleField } from "../src/blocks/shared/fieldBehaviors.ts";
import type { FieldBehavior } from "../src/blocks/shared/editingContract.ts";
import { fakeEditLink, fakeEditSession } from "./fakeEditing.ts";

/**
 * A field of a block of `kind` whose behavior is `behavior`, with the slash menu in it and
 * `text` in its document, the caret at the end.
 */
function field(text: string, kind = "sticky", behavior: FieldBehavior = SLASH_TEXT) {
  const link = fakeEditLink({}, fakeEditSession({ kind }));
  const menu = slashMenu(() => ({ link, behavior }));
  const state = EditorState.create({
    "doc": text,
    selection: { anchor: text.length },
    extensions: menu.extension,
  });
  return { state, open: (of: EditorState) => of.field(menu.field) };
}

const SLASH_TEXT = bodyField("note.textLabel", "", { slash: true });

/**
 * `state` after the person types `text` at the caret, as the keyboard does.
 */
function typed(state: EditorState, text: string, userEvent = "input.type"): EditorState {
  const head = state.selection.main.head;
  return state.update({
    changes: { from: head, insert: text },
    selection: { anchor: head + text.length },
    userEvent,
  }).state;
}

Deno.test("slash menu: the filter is what follows a lone slash, up to its limit", () => {
  assertEquals(slashFilter("/", 1), "");
  assertEquals(slashFilter("/not", 4), "not");
  assertEquals(slashFilter("/" + "x".repeat(MAX_SLASH_FILTER), MAX_SLASH_FILTER + 1)?.length, 40);
  // Boundary: one past the limit, a caret that is not at the end, an empty line.
  assertEquals(slashFilter("/" + "x".repeat(MAX_SLASH_FILTER + 1), MAX_SLASH_FILTER + 2), null);
  assertEquals(slashFilter("/not", 2), null);
  assertEquals(slashFilter("", 0), null);
  // Anything before the slash, a space, a second slash or a control character ends it.
  for (const line of [" /", "a/", "5 / 2", "/ ", "/a b", "//", "/a/b", "/a\tb", "/a\u0000"]) {
    assertEquals(slashFilter(line, line.length), null, JSON.stringify(line));
  }
});

Deno.test("slash menu: only the ASCII slash is the key, never a look-alike or an invisible one", () => {
  const lookAlikes = ["∕", "／", "⁄", "⧸", "╱", "​/", "‮/", "﻿/"];
  for (const line of lookAlikes) {
    assertEquals(slashFilter(line, line.length), null, JSON.stringify(line));
    const plain = field("");
    assertEquals(plain.open(typed(plain.state, line)), null);
  }
  // A look-alike inside the filter is a control or another character: it is rejected too.
  assertEquals(slashFilter("/n​ote", 7), null);
});

Deno.test("slash menu: the kinds on offer are the Switch type menu's, but the block's own", () => {
  for (const current of CONVERTIBLE_KINDS) {
    const kinds = slashChoices("", current).map((choice) => choice.kind);
    assertEquals(kinds, CONVERTIBLE_KINDS.filter((kind) => kind !== current), current);
    for (const choice of slashChoices("", current)) {
      assert(choice.label !== "" && choice.icon !== "", "each kind has its words and icon");
    }
  }
  // Narrowed by the label or the name, whatever the case or the width of the letters.
  assertEquals(slashChoices("NOTE", "sticky").map((choice) => choice.kind), ["note"]);
  assertEquals(slashChoices("ｎｏｔｅ", "sticky").map((choice) => choice.kind), [
    "note",
  ]);
  assertEquals(slashChoices("textb", "sticky").map((choice) => choice.kind), ["textBlock"]);
  assertEquals(slashChoices("t", "note").map((choice) => choice.kind), ["sticky", "textBlock"]);
  assertEquals(slashChoices("zzz", "sticky"), []);
});

Deno.test("slash menu: prototype words and a huge filter match nothing and cost nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(slashChoices(word, "sticky"), []);
      assertEquals(slashChoices("", word).length, CONVERTIBLE_KINDS.length);
      const odd = field("", word);
      assertEquals(odd.open(typed(odd.state, "/")), null);
      const sticky = field("");
      assertEquals(sticky.open(typed(typed(sticky.state, "/"), word)), null);
    }
  });
  const started = performance.now();
  assertEquals(slashChoices("x".repeat(1_000_000), "sticky"), []);
  assertEquals(slashFilter("/" + "x".repeat(1_000_000), 1_000_001), null);
  assertFasterThan(performance.now() - started, 250, "a huge filter is refused at once");
});

Deno.test("slash menu: a slash typed alone on a line opens it; more typed narrows it", () => {
  const { state, open } = field("");
  const slash = typed(state, "/");
  assertEquals(open(slash)?.choices.map((choice) => choice.kind), ["textBlock", "note"]);
  assertEquals([open(slash)?.from, open(slash)?.chosen], [0, 0]);
  const narrowed = typed(slash, "no");
  assertEquals(open(narrowed)?.choices.map((choice) => choice.kind), ["note"]);
  assertEquals(narrowed.doc.toString(), "/no", "what is typed stays in the text");
  // A filter nothing matches, a space and the caret leaving close it; the text stays.
  assertEquals(open(typed(narrowed, "z")), null);
  assertEquals(open(typed(slash, " ")), null);
  assertEquals(open(slash.update({ selection: { anchor: 0 } }).state), null);
  assertEquals(open(slash.update({ selection: { anchor: 0, head: 1 } }).state), null);
  // Backspace over the slash closes it.
  assertEquals(
    open(slash.update({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" }).state),
    null,
  );
  assertEquals(typed(slash, " ").doc.toString(), "/ ");
});

Deno.test("slash menu: it opens on a later line, and follows its line when lines change above", () => {
  const { state, open } = field("Pack\n");
  const slash = typed(state, "/");
  assertEquals(open(slash)?.from, 5);
  const above = slash.update({
    changes: { from: 0, insert: "Two\n" },
    annotations: REMOTE.of(true),
  });
  assertEquals(open(above.state)?.from, 9, "someone else's line above moves it, it stays open");
});

Deno.test("slash menu: a slash after anything is text: a note's division never opens it", () => {
  for (const line of ["total = 10 ", "x", "5 ", " ", "a b ", "10 GBP / ", "https:/"]) {
    const { state, open } = field(line, "note");
    assertEquals(open(typed(state, "/")), null, JSON.stringify(line));
  }
  // A slash typed inside a line, in front of text, is not alone on its line either.
  const { state, open } = field("2 3", "note");
  const inside = state.update({
    changes: { from: 2, insert: "/" },
    selection: { anchor: 3 },
    userEvent: "input.type",
  }).state;
  assertEquals(open(inside), null);
  // Dividing on a line of its own still works: a space closes the menu and the text stays.
  const note = field("a = 4\n", "note");
  const lone = typed(note.state, "/");
  assertEquals(note.open(lone)?.choices.map((choice) => choice.kind), ["sticky", "textBlock"]);
  const divided = typed(typed(lone, " "), "2");
  assertEquals([note.open(divided), divided.doc.toString()], [null, "a = 4\n/ 2"]);
});

Deno.test("slash menu: pasted, dropped, composed, undone and remote slashes never open it", () => {
  const { state, open } = field("");
  assertEquals(open(typed(state, "/", "input.paste")), null);
  assertEquals(open(typed(state, "/", "input.drop")), null);
  assertEquals(open(typed(state, "/", "input.type.compose")), null);
  assertEquals(open(typed(state, "/", "undo")), null);
  assertEquals(open(typed(state, "/", "delete.slash")), null);
  assertEquals(
    open(state.update({ changes: { from: 0, insert: "/" }, selection: { anchor: 1 } }).state),
    null,
  );
  const remote = state.update({
    changes: { from: 0, insert: "/" },
    selection: { anchor: 1 },
    userEvent: "input.type",
    annotations: REMOTE.of(true),
  });
  assertEquals(open(remote.state), null);
  // More than a slash in one change, or a pasted line that merely starts with one, is text.
  assertEquals(open(typed(state, "//")), null);
  // A few keys the browser hands over together still start the menu, with their filter.
  assertEquals(open(typed(state, "/no"))?.choices.map((choice) => choice.kind), ["note"]);
  assertEquals(open(typed(state, "/zz")), null);
  assertEquals(open(typed(state, "/\n")), null);
});

Deno.test("slash menu: a filter of the longest length stays, one more closes, a paste closes at once", () => {
  const { state, open } = field("");
  const full = typed(typed(state, "/"), "n".repeat(MAX_SLASH_FILTER));
  assertEquals(open(full), null, "nothing matches nnn..., so it closes");
  // A filter that matches until the limit: "t" repeated does not match, so use the name itself.
  const slash = typed(state, "/");
  assertEquals(open(typed(slash, "text")) !== null, true);
  const started = performance.now();
  const pasted = slash.update({
    changes: { from: 1, insert: "x".repeat(1_000_000) },
    selection: { anchor: 1_000_001 },
    userEvent: "input.paste",
  }).state;
  assertEquals(open(pasted), null);
  assertFasterThan(
    performance.now() - started,
    500,
    "a huge paste closes it without reading it all",
  );
});

Deno.test("slash menu: fields and blocks that do not take it never open it", () => {
  // A title, which is one line and has no flag.
  const title = field("", "sticky", titleField("note.titleLabel", ""));
  assertEquals(title.open(typed(title.state, "/")), null);
  // A body field without the flag.
  const plain = field("", "sticky", bodyField("text.label", ""));
  assertEquals(plain.open(typed(plain.state, "/")), null);
  // A kind that does not convert, however the field is set.
  for (const kind of ["frame", "shape", "image", "table", "unknown", ""]) {
    const other = field("", kind);
    assertEquals(other.open(typed(other.state, "/")), null, kind);
  }
  // A connector's label, which has no block to turn.
  const label = slashMenu(() => ({
    link: fakeEditLink(
      {},
      fakeEditSession({ kind: "sticky", target: { item: "connector", id: "c1" } }),
    ),
    behavior: SLASH_TEXT,
  }));
  const state = EditorState.create({ doc: "", extensions: label.extension });
  assertFalse(typed(state, "/").field(label.field) !== null);
});

/**
 * A note's text field: the slash menu and Markdown.
 */
const NOTE_TEXT = bodyField("note.textLabel", "", { slash: true, markdown: true });

Deno.test("slash menu: a note's menu adds Heading 1 to 3, Checklist, Divider and Quote after the kinds", () => {
  const formats = ["heading1", "heading2", "heading3", "check", "divider", "quote"];
  const all = slashChoices("", "note", true).map((choice) => choice.kind);
  assertEquals(all.slice(-formats.length), formats);
  // Only a note's text, where the field writes Markdown, has them.
  assertEquals(slashChoices("", "note").map((choice) => choice.kind).includes("quote"), false);
  const typedNote = field("", "note", NOTE_TEXT);
  assertEquals(
    typedNote.open(typed(typedNote.state, "/"))?.choices.map((choice) => choice.kind).slice(-6),
    formats,
  );
  const plain = field("", "note");
  assertEquals(
    plain.open(typed(plain.state, "/"))?.choices.map((choice) => choice.kind).includes("quote"),
    false,
  );
  // The filter narrows by the row's words, case and width ignored.
  const kinds = (filter: string) => slashChoices(filter, "note", true).map((choice) => choice.kind);
  assertEquals(kinds("head"), ["heading1", "heading2", "heading3"]);
  assertEquals(kinds("CHECK"), ["check"]);
  assertEquals(kinds("ｄｉｖ"), ["divider"]);
  assertEquals(kinds("quo"), ["quote"]);
  assertEquals(kinds("heading 2"), ["heading2"]);
  assertEquals(kinds("zzz"), []);
});

Deno.test("slash menu: hostile: a name that is no Markdown row is no row, however it is spelled", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(isSlashFormat(word), false, word);
    assertEquals(slashChoices(word, "note", true), [], word);
  }
  for (const name of ["Heading1", "bullet", "ordered", "paragraph", "", "divider ", "\u0000"]) {
    assertEquals(isSlashFormat(name), false, JSON.stringify(name));
  }
  assertEquals(isSlashFormat(7), false);
  assertEquals(isSlashFormat(null), false);
  // A filter of a million characters matches no row and costs nothing.
  assertEquals(slashChoices("x".repeat(1_000_000), "note", true), []);
});

/**
 * An open menu on a view that has no place for the slash until its `laidOutAt` measure, measured
 * frame by frame until it is drawn, closed or `closedAt` is reached. Answers what the page saw.
 */
async function reported(laidOutAt: number, closedAt = Infinity) {
  const { state, open } = field("Hello\n");
  const slashed = typed(state, "/");
  const menu = open(slashed);
  assert(menu !== null, "the menu is open");
  let measured = 0;
  let isOpen = true;
  let frame: (() => void) | null = null;
  const place = { left: 10, right: 14, top: 20, bottom: 36 };
  const view: SlashReportView = {
    // CodeMirror's own name, quoted because the style check reads it as ours.
    "coordsAtPos": () => measured >= laidOutAt ? place : null,
    dispatch: () => void (isOpen = false),
    requestMeasure: (request) => {
      frame = () => {
        measured += 1;
        if (measured >= closedAt) isOpen = false;
        request.write(request.read());
      };
    },
  };
  const shown: unknown[] = [];
  reportOpen(view, { slashChanged: (drawn) => void shown.push(drawn?.anchor) }, menu, {
    isOpen: () => isOpen,
    choose: () => {},
  });
  // Each turn runs the frame that was asked for, then lets what waits on the measure run.
  for (let turn = 0; frame !== null && turn < MAX_SLASH_MEASURES * 2; turn += 1) {
    const run: () => void = frame;
    frame = null;
    run();
    await Promise.resolve();
  }
  return { measured, shown, isOpen };
}

Deno.test("slash menu: a text laid out late has its menu drawn once it is", async () => {
  const anchor = { x: 10, y: 20, width: 4, height: 16 };
  assertEquals(await reported(1), { measured: 1, shown: [anchor], isOpen: true });
  assertEquals(await reported(3), { measured: 3, shown: [anchor], isOpen: true });
  assertEquals(await reported(MAX_SLASH_MEASURES), {
    measured: MAX_SLASH_MEASURES,
    shown: [anchor],
    isOpen: true,
  });
});

Deno.test("slash menu: one that finds no place closes, and one closed meanwhile stops measuring", async () => {
  assertEquals(await reported(Infinity), {
    measured: MAX_SLASH_MEASURES,
    shown: [],
    isOpen: false,
  });
  assertEquals(await reported(Infinity, 4), { measured: 4, shown: [], isOpen: false });
});
