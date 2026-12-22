/**
 * @module
 * Tests for the toolbar's text controls (#203, blocks/shared/textSections.ts): while a block is
 * edited its kind's text sections take the bar, each control showing its format on, off or mixed
 * where the person is and running the same view command as its key; a note's row is Markdown;
 * with stickies and text blocks selected, bold to strikethrough mark their whole text as one
 * `board.blocks.format`. Hostile and real paths: a mixed selection shows only shared controls, a
 * note in it hides them, locked blocks are left out, a field with no formatting dims the
 * controls with the reason, prototype names as ids stay ids, and 10,000 stickies compose quickly.
 */
import { STICKY_VIEW } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { BLOCK_VIEWS, viewOf } from "../src/blocks/registry.ts";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import {
  type ComposedSection,
  type ComposeOptions,
  composeToolbar,
} from "../src/blocks/selectionToolbar.ts";
import type { EditedText } from "../src/blocks/shared/contract.ts";
import {
  MARKDOWN_SECTIONS,
  noFormatHere,
  TEXT_MARKS_SECTION,
  textSections,
} from "../src/blocks/shared/textSections.ts";
import {
  type EditFormatting,
  formatInEdit,
  listInEdit,
  wholeTextState,
} from "../src/textFormat.ts";
import { ComposedToolbar, type EditWatch } from "../src/composedToolbar.ts";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "hello world",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The offer of each kind for `blocks`, its view's sections, as the kind instances make them.
 */
function offers(blocks: readonly SceneBlock[]): ToolbarOffer[] {
  const kinds = [...new Set(blocks.map((entry) => entry.kind))];
  return kinds.map((kind) => ({
    kind,
    sections:
      [...Object.values(BLOCK_VIEWS), STICKY_VIEW].find((view) => view.kind === kind)?.toolbar ??
        [],
    blocks: blocks.filter((entry) => entry.kind === kind),
  }));
}

/**
 * The bar for `blocks`, with `options` over no edit.
 */
function bar(
  blocks: readonly SceneBlock[],
  options: Partial<ComposeOptions> = {},
): readonly ComposedSection[] {
  return composeToolbar(offers(blocks), {
    editing: false,
    covers: true,
    lockedBy: () => undefined,
    ...options,
  });
}

/**
 * The control `id` of section `section` on a bar.
 */
function control(sections: readonly ComposedSection[], section: string, id: string) {
  const found = sections.find((entry) => entry.id === section)?.controls
    .find((entry) => entry.control.id === id);
  if (found === undefined) throw new Error(`no ${section}.${id}`);
  return found;
}

/**
 * What a sticky's text holds with "world" bold and the selection over "o w".
 */
const STICKY_TEXT: EditedText = {
  field: "text",
  marks: { bold: "mixed", italic: false, underline: true, strike: false, link: false },
};

Deno.test("text sections: each kind offers the formats its export carries", () => {
  const ids = (kind: "sticky" | "textBlock") =>
    textSections(present(viewOf(kind), kind).definition).map((section) => section.id);
  assertEquals(ids("sticky"), [
    "edit.style.size.auto.fontSize",
    "edit.marks.bold.italic.underline.strike",
    "edit.style.align.textAlign.verticalAlign",
    "edit.link",
  ]);
  assertEquals(ids("textBlock"), [
    "edit.style.size.fontSize",
    "edit.marks.bold.italic.underline.strike",
    "edit.style.align.textAlign",
    "edit.lists",
    "edit.link",
    "edit.textColor",
    "edit.highlight",
  ]);
  // A shape's sections are the shapes plugin's toolbar test's.
  // A note's text takes no marks: its row is Markdown, with no underline.
  assertEquals(textSections(BLOCK_VIEWS.note.definition), []);
  const noteControls = MARKDOWN_SECTIONS.flatMap((section) => section.controls).map((entry) =>
    entry.id
  );
  assertEquals(noteControls, [
    "style",
    "bold",
    "italic",
    "strike",
    "code",
    "bullet",
    "ordered",
    "check",
    "link",
  ]);
  // Every text section shows only during an edit; the whole text marks only out of one.
  for (const section of [...textSections(BLOCK_VIEWS.textBlock.definition), ...MARKDOWN_SECTIONS]) {
    assertEquals(section.mode, "text", section.id);
  }
  assertEquals(TEXT_MARKS_SECTION.mode, "block");
});

Deno.test("text sections: an edit keeps one bar, its text sections in place of the whole text ones (#1794)", () => {
  const sticky = block("s1", "sticky");
  const editing = bar([sticky], { editing: true, text: STICKY_TEXT });
  // One bar, as the reference whiteboard keeps: the block sections stay, and the edit's sections
  // stand in for the whole text marks and the style items it sets, Link to giving way to the edit's
  // link. The reaction button stays (#232, ADR-0184), and Lock follows Comment, in the one order of
  // every bar.
  assertEquals(editing.map((section) => section.id), [
    "switch-type",
    "sticky.fontStyle",
    "edit.style.size.auto.fontSize",
    "edit.marks.bold.italic.underline.strike",
    "edit.style.align.textAlign.verticalAlign",
    "edit.link",
    "sticky.size",
    "style.fill.sticky.custom",
    "sticky.author",
    "sticky.tags",
    "react",
    "comment",
    "lock",
  ]);
  const ids = editing.map((section) => section.id);
  for (const gone of ["edit", "text.marks", "text.italic", "style.size.auto.fontSize"]) {
    assertEquals(ids.includes(gone), false, gone);
  }
  assertEquals(control(editing, "edit.marks.bold.italic.underline.strike", "bold").state, "mixed");
  assertEquals(
    control(editing, "edit.marks.bold.italic.underline.strike", "underline").state,
    true,
  );
  // Each runs its key's command, for the text where the person is.
  assertEquals(control(editing, "edit.marks.bold.italic.underline.strike", "bold").does, {
    command: "app.text.format",
    each: [{ mark: "bold" }],
  });
  assertEquals(control(editing, "edit.link", "link").does, {
    command: "app.text.link",
    each: [{}],
  });
  assertEquals(
    control(editing, "edit.marks.bold.italic.underline.strike", "bold").control.shortcut,
    "Ctrl B",
  );
  // Out of the edit, the block's own sections are back.
  const resting = bar([sticky]).map((section) => section.id);
  assert(resting.includes("text.marks") && resting.includes("lock"));
  assert(!resting.some((id) => id.startsWith("edit.")));
});

Deno.test("text sections: a field that takes no formatting dims the controls, saying why", () => {
  const title: EditedText = { field: "title", marks: {} };
  const editing = bar([block("s1", "sticky")], { editing: true, text: title });
  const bold = control(editing, "edit.marks.bold.italic.underline.strike", "bold");
  assertEquals(bold.enabled, { reason: noFormatHere() });
  assertEquals(control(editing, "edit.link", "link").enabled, { reason: noFormatHere() });
  // Before the field is on screen, the controls are usable and show off.
  const opening = bar([block("s1", "sticky")], { editing: true, text: null });
  assertEquals(control(opening, "edit.marks.bold.italic.underline.strike", "bold").enabled, true);
  assertEquals(control(opening, "edit.marks.bold.italic.underline.strike", "bold").state, false);
});

Deno.test("text sections: a text block's lists, and a note's Markdown row", () => {
  const listed: EditedText = {
    field: "text",
    marks: { bold: false },
    lists: { bullet: "mixed", ordered: false },
  };
  const text = bar([block("t1", "textBlock")], { editing: true, text: listed });
  assertEquals(control(text, "edit.lists", "bullet").state, "mixed");
  assertEquals(control(text, "edit.lists", "ordered").does, {
    command: "app.text.list",
    each: [{ list: "ordered" }],
  });
  // The Checklist toggle (#1740): off here, on over lines that are all checklist items, and it
  // runs the same command with the list `check`.
  assertEquals(control(text, "edit.lists", "check").state, false);
  assertEquals(control(text, "edit.lists", "check").does, {
    command: "app.text.list",
    each: [{ list: "check" }],
  });
  const checked: EditedText = {
    field: "text",
    marks: { bold: false },
    lists: { bullet: false, ordered: false, check: true },
  };
  const done = bar([block("t1", "textBlock")], { editing: true, text: checked });
  assertEquals(control(done, "edit.lists", "check").state, true);
  const markdown: EditedText = {
    field: "text",
    marks: {},
    markdown: {
      bold: true,
      italic: false,
      strike: false,
      code: false,
      heading: 2,
      bullet: false,
      ordered: true,
    },
  };
  const note = bar([block("n1", "note")], { editing: true, text: markdown });
  // The one text bar's order while editing (K4, #1740): Text style first, Text color before Align.
  assertEquals(note.map((section) => section.id), [
    "switch-type",
    "edit.markdown.style",
    "style.font.fontFamily",
    "style.size.fontSize",
    "edit.markdown.marks",
    "style.textColor.board.custom.textOpacity",
    "style.align.textAlign.verticalAlign",
    "edit.markdown.lists",
    "edit.markdown.link",
    "style.border.board.none.custom.borderOpacity.borderStyle.borderWidth",
    "style.fill.board.none.custom.fillOpacity",
    "collapse",
    "react",
    "comment",
    "lock",
  ]);
  assertEquals(control(note, "edit.markdown.style", "style").state, "heading2");
  assertEquals(control(note, "edit.markdown.marks", "bold").state, true);
  assertEquals(control(note, "edit.markdown.lists", "ordered").state, true);
  assertEquals(control(note, "edit.markdown.marks", "code").does, {
    command: "app.text.markdown",
    each: [{ format: "code" }],
  });
  // The title field of a note is no Markdown: the row is dimmed there.
  const titled = bar([block("n1", "note")], { editing: true, text: { field: "title", marks: {} } });
  assertEquals(control(titled, "edit.markdown.marks", "bold").enabled, { reason: noFormatHere() });
});

Deno.test("text sections: selected stickies and text blocks mark their whole text", () => {
  const plain = block("s1", "sticky");
  const bold = block("s2", "sticky", { marks: [{ from: 0, to: 11, mark: "bold" }] });
  const part = block("t1", "textBlock", { marks: [{ from: 0, to: 5, mark: "bold" }] });
  assertEquals(wholeTextState([bold], "bold"), true);
  assertEquals(wholeTextState([plain], "bold"), false);
  assertEquals(wholeTextState([part], "bold"), "mixed");
  assertEquals(wholeTextState([plain, bold], "bold"), "mixed");
  // A sticky and a text block share the section; one change, every block named.
  const shared = bar([plain, part]);
  assertEquals(control(shared, "text.marks", "bold").state, "mixed");
  assertEquals(control(shared, "text.marks", "bold").does, {
    command: "board.blocks.format",
    each: [{ ids: ["s1", "t1"], mark: "bold", value: true }],
  });
  // Every block bold all through: the press takes it away.
  assertEquals(control(bar([bold]), "text.marks", "bold").does, {
    command: "board.blocks.format",
    each: [{ ids: ["s2"], mark: "bold", value: false }],
  });
  // A note in the selection takes no marks: the section is not shown.
  assert(!bar([plain, block("n1", "note")]).some((section) => section.id === "text.marks"));
  // A shape's bar has no whole text marks: only stickies and text blocks offer them.
  assert(!bar([plain, block("h1", "shape")]).some((section) => section.id === "text.marks"));
});

Deno.test("text sections: locked and empty blocks are left out of the whole text marks", () => {
  const locked = block("s1", "sticky", { locked: true });
  const open = block("s2", "sticky");
  assertEquals(control(bar([locked, open]), "text.italic", "italic").does, {
    command: "board.blocks.format",
    each: [{ ids: ["s2"], mark: "italic", value: true }],
  });
  const empty = bar([block("s3", "sticky", { text: "" })]);
  assertEquals(control(empty, "text.marks", "bold").enabled, {
    reason: "There is no text to format",
  });
  assertEquals(control(empty, "text.marks", "bold").does, {
    command: "board.blocks.format",
    each: [],
  });
});

Deno.test("text sections: hostile: prototype names as ids stay ids", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = PROTOTYPE_WORDS.map((word) => block(word, "sticky"));
    const does = control(bar(blocks), "text.strike", "strike").does;
    assertEquals(does, {
      command: "board.blocks.format",
      each: [{ ids: [...PROTOTYPE_WORDS], mark: "strike", value: true }],
    });
  });
});

Deno.test("text sections: 10,000 stickies compose their whole text marks quickly", () => {
  const blocks = Array.from({ length: 10_000 }, (_, index) =>
    block(`s${index}`, "sticky", {
      marks: index % 2 === 0 ? [{ from: 0, to: 11, mark: "bold" }] : [],
    }));
  const started = performance.now();
  const composed = bar(blocks);
  const took = performance.now() - started;
  assertEquals(control(composed, "text.marks", "bold").state, "mixed");
  assertFasterThan(took, 200, `took ${took.toFixed(1)} ms`);
});

/**
 * An edit whose phase and formats are set by hand, counting the listeners of each.
 */
class FakeEdit implements EditWatch {
  phase = "editing";
  text: EditedText | null = STICKY_TEXT;
  readonly listeners = new Set<() => void>();
  readonly formatListeners = new Set<() => void>();
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  formats(): EditedText | null {
    return this.text;
  }
  subscribeFormats(listener: () => void): () => void {
    this.formatListeners.add(listener);
    return () => this.formatListeners.delete(listener);
  }
}

Deno.test("composed toolbar: the formats where the person is draw the bar only when they change", () => {
  const sticky = block("s1", "sticky");
  let composed = 0;
  const source = {
    subscribe: () => () => {},
    snapshot: () => 1,
    toolbarOffers: () => {
      composed++;
      return offers([sticky]);
    },
    covers: () => true,
  };
  const edit = new FakeEdit();
  const toolbar = new ComposedToolbar(source, edit, () => undefined);
  let heard = 0;
  const stop = toolbar.subscribe(() => heard++);
  const first = toolbar.sections();
  assertEquals(toolbar.sections(), first);
  assertEquals(composed, 1, "the same formats object: not composed again");
  // New formats that show the same: composed, the same array kept.
  edit.text = { ...STICKY_TEXT };
  for (const listener of edit.formatListeners) listener();
  assert(toolbar.sections() === first);
  assertEquals(composed, 2);
  // Bold on all through the selection: a new bar.
  edit.text = { ...STICKY_TEXT, marks: { ...STICKY_TEXT.marks, bold: true } };
  const next = toolbar.sections();
  assert(next !== first);
  assertEquals(control(next, "edit.marks.bold.italic.underline.strike", "bold").state, true);
  assertEquals(heard, 1);
  stop();
  assertEquals(edit.formatListeners.size, 0);
  assertEquals(edit.listeners.size, 0);
});

/**
 * An edit whose field takes marks and lists (`rich`) or is a note's Markdown, logging each verb.
 */
function fakeFormatting(phase: string, rich: boolean): EditFormatting & { log: string[] } {
  const log: string[] = [];
  return {
    phase,
    log,
    toggleMark: (mark) => {
      if (rich) log.push(`mark ${mark}`);
      return rich;
    },
    setMark: (mark, value) => {
      if (rich) log.push(`set ${mark} ${value ?? "none"}`);
      return rich;
    },
    toggleList: (list) => {
      if (rich) log.push(`list ${list}`);
      return rich;
    },
    markdown: (format) => {
      if (!rich) log.push(`markdown ${format}`);
      return !rich;
    },
  };
}

Deno.test("text format: the keys go to the field being edited, a note's as Markdown", () => {
  const sticky = fakeFormatting("editing", true);
  assert(formatInEdit(sticky, "bold"));
  assert(listInEdit(sticky, "bullet"));
  assertEquals(sticky.log, ["mark bold", "list bullet"]);
  const note = fakeFormatting("editing", false);
  for (const mark of ["bold", "italic", "strike", "underline"] as const) {
    assert(formatInEdit(note, mark), mark);
  }
  assert(listInEdit(note, "ordered"));
  assert(listInEdit(note, "check"));
  // A done item is only ever pressed, never asked of a note as Markdown.
  assertEquals(listInEdit(note, "checked"), false);
  // Underline has no Markdown: nothing is written, and the selected blocks are left alone.
  assertEquals(note.log, [
    "markdown bold",
    "markdown italic",
    "markdown strike",
    "markdown ordered",
    "markdown check",
  ]);
  // With no edit open the keys format the selected blocks instead.
  const idle = fakeFormatting("idle", true);
  assertEquals(formatInEdit(idle, "bold"), false);
  assertEquals(idle.log, []);
  // A name that is no mark writes nothing.
  for (const word of PROTOTYPE_WORDS) {
    assert(Reflect.apply(formatInEdit, undefined, [note, word]), word);
  }
  assertEquals(note.log.length, 5);
});
