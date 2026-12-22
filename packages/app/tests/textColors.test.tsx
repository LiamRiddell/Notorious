/**
 * @module
 * Tests for the text color and the highlight (#211, ADR-0121): highlighted text keeps 4.5:1
 * against its highlight in both themes, a color mark winning over the highlight's ink; the
 * editing toolbar's Text color and Highlight show the color where the person is and run
 * `app.text.color`; the block bar's Highlight runs one `board.blocks.format` over the whole text
 * of the selected text blocks and shapes; `app.text.color` refuses what is no color; and in an
 * edit a color goes over the selection as one undo step, or at a caret onto the text typed next.
 * Hostile and real paths: prototype names and CSS as colors, a sticky or a note in the selection,
 * locked and empty blocks, the keyboard gone to the palette, a closed edit, 10,000 blocks.
 */
import { contrastRatio } from "@notorious/common";
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  median,
  PROTOTYPE_WORDS,
  scaledLimit,
} from "#test-kit";
import {
  BOARD_COLORS,
  HIGHLIGHT_COLORS,
  highlightInk,
  NO_STYLE,
  type TextMark,
} from "@notorious/model/blocks";
import { BOARD_PALETTE, color, type ThemeName } from "@notorious/ui";
import { InputError } from "@notorious/commands";
import type { SceneBlock } from "@notorious/canvas";
import { BLOCK_VIEWS } from "../src/blocks/registry.ts";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import {
  type ComposedSection,
  type ComposeOptions,
  composeToolbar,
  markColorRows,
  markColorRun,
} from "../src/blocks/selectionToolbar.ts";
import type { EditedText, EditField, FieldView } from "../src/blocks/shared/contract.ts";
import { noFormatHere, TEXT_HIGHLIGHT_SECTION } from "../src/blocks/shared/textSections.ts";
import { controlCommands, TOOLBAR_SECTIONS } from "../src/blocks/toolbarRegistry.ts";
import { highlightInkCss, markCss } from "../src/blocks/shared/markLook.ts";
import { MarkedText } from "../src/blocks/shared/markedText.tsx";
import {
  colorInEdit,
  colorSelectionCall,
  type EditFormatting,
  wholeTextColor,
} from "../src/textFormat.ts";
import { markExtensions, marksOf, markValue } from "../src/editing/markField.ts";
import { colorState, editedTextOf, sameEditedText } from "../src/editing/textFormats.ts";
import { SessionLink } from "../src/editing/sessionLink.ts";
import { SessionSender } from "../src/editing/sessionSender.ts";
import { bodyField } from "../src/blocks/shared/fieldBehaviors.ts";
import { PageCommandError, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";
import { fakeEditSession } from "./fakeEditing.ts";

/**
 * The themes, light first.
 */
const THEMES: readonly ThemeName[] = ["light", "dark"];

/**
 * A highlight's ink as a theme draws it, `#rrggbb`.
 */
function inkIn(highlight: string, theme: ThemeName): string {
  const ink = highlightInk(highlight);
  if (ink === null) throw new Error(`no ink for ${highlight}`);
  return "palette" in ink ? BOARD_PALETTE[theme][ink.palette].ink : ink.custom;
}

/**
 * A highlight's fill as a theme draws it, `#rrggbb`.
 */
function fillIn(highlight: string, theme: ThemeName): string {
  const named = BOARD_COLORS.find((name) => name === highlight);
  return named === undefined ? highlight : BOARD_PALETTE[theme][named].fill;
}

Deno.test("highlight: every highlight color keeps the theme's text 4.5:1 in both themes", () => {
  for (const theme of THEMES) {
    // The ink of white is the text color the theme draws on a card: the kit's foreground.
    assertEquals(BOARD_PALETTE[theme].white.ink, color("foreground", theme), theme);
    for (const name of HIGHLIGHT_COLORS) {
      const ratio = contrastRatio(inkIn(name, theme), fillIn(name, theme));
      assert(ratio >= 4.5, `${name} in ${theme}: ${ratio.toFixed(2)}:1`);
      assertEquals(inkIn(name, theme), color("foreground", theme), `${name} in ${theme}`);
    }
  }
});

Deno.test("highlight: any palette or custom color as a highlight still reads 4.5:1", () => {
  // An agent may set any board color or a custom one: the ink is chosen so it reads there too.
  for (const theme of THEMES) {
    for (const name of BOARD_COLORS) {
      const ratio = contrastRatio(inkIn(name, theme), fillIn(name, theme));
      assert(ratio >= 4.5, `${name} in ${theme}: ${ratio.toFixed(2)}:1`);
    }
  }
  for (const custom of ["#000000", "#ffffff", "#777777", "#757575", "#ffdc5c", "#1c1c1e"]) {
    const ratio = contrastRatio(inkIn(custom, "light"), custom);
    assert(ratio >= 4.5, `${custom}: ${ratio.toFixed(2)}:1`);
  }
  // What is no color has no ink, prototype names and CSS above all.
  for (const value of [...PROTOTYPE_WORDS, "url(x)", "#fff;background:url(x)", "#ff", 3, null]) {
    assertEquals(highlightInk(value), null, String(value));
    assertEquals(highlightInkCss(value), undefined, String(value));
  }
});

Deno.test("highlight: cards draw highlighted text in its ink, a color mark winning", () => {
  assertEquals(markCss("highlight", "yellow"), {
    backgroundColor: "var(--board-color-yellow)",
    borderRadius: "0.15em",
    color: "var(--mark-color, var(--board-color-white-ink))",
  });
  // A dark highlight an agent set takes its own ink; a custom one black or white.
  assertEquals(
    markCss("highlight", "dark_blue").color,
    "var(--mark-color, var(--board-color-dark-blue-ink))",
  );
  assertEquals(markCss("highlight", "#000000").color, "var(--mark-color, #ffffff)");
  // One run colored and highlighted: the color mark's color is the one the highlight draws.
  const marks: TextMark[] = [
    { from: 0, to: 5, mark: "color", value: "red" },
    { from: 0, to: 5, mark: "highlight", value: "yellow" },
  ];
  const html = renderToStaticMarkup(<MarkedText text="hello world" marks={marks} />);
  assertStringIncludes(html, "--mark-color:var(--board-color-red)");
  assertStringIncludes(html, "color:var(--mark-color, var(--board-color-white-ink))");
  // Script-shaped text stays characters under a highlight.
  const script = renderToStaticMarkup(
    <MarkedText
      text="<img onerror=x>"
      marks={[{ from: 0, to: 4, mark: "highlight", value: "yellow" }]}
    />,
  );
  assert(!script.includes("<img"));
});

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
 * The bar for `blocks`, its kinds' sections, with `options` over no edit.
 */
function bar(
  blocks: readonly SceneBlock[],
  options: Partial<ComposeOptions> = {},
): readonly ComposedSection[] {
  const kinds = [...new Set(blocks.map((entry) => entry.kind))];
  const offers: ToolbarOffer[] = kinds.map((kind) => ({
    kind,
    sections: Object.values(BLOCK_VIEWS).find((view) => view.kind === kind)?.toolbar ?? [],
    blocks: blocks.filter((entry) => entry.kind === kind),
  }));
  return composeToolbar(offers, {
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
 * What a text block's text holds with a red word and a partly highlighted selection.
 */
const TEXT_BLOCK_TEXT: EditedText = {
  field: "text",
  marks: { bold: false, color: true, highlight: "mixed" },
  colors: { color: "red", highlight: "mixed" },
};

Deno.test("text color: an edit's bar shows the color and the highlight where the person is", () => {
  const editing = bar([block("t1", "textBlock")], { editing: true, text: TEXT_BLOCK_TEXT });
  const ids = editing.map((section) => section.id);
  // In the reference whiteboard's text order (K4, #1740): after the marks, before the alignment.
  assert(ids.indexOf("edit.textColor") > ids.indexOf("edit.marks.bold.italic.underline.strike"));
  assert(ids.indexOf("edit.textColor") < ids.indexOf("edit.style.align.textAlign"));
  assert(ids.indexOf("edit.highlight") > ids.indexOf("edit.textColor"));
  const text = control(editing, "edit.textColor", "color");
  assertEquals(text.state, "red");
  assertEquals(text.markColor?.value, "red");
  assertEquals(text.markColor?.item.palette, "board");
  assertEquals(text.markColor?.item.allowCustom, true);
  const highlight = control(editing, "edit.highlight", "highlight");
  assertEquals(highlight.state, "mixed");
  assertEquals(highlight.markColor?.item.palette, "highlight");
  assertEquals(highlight.markColor?.item.allowCustom, false);
  // A color chosen runs app.text.color with it; No color takes it away.
  const target = highlight.markColor;
  assert(target !== undefined);
  assertEquals(markColorRun(target, "yellow"), {
    command: "app.text.color",
    each: [{ mark: "highlight", value: "yellow" }],
  });
  assertEquals(markColorRun(target, "none"), {
    command: "app.text.color",
    each: [{ mark: "highlight", value: null }],
  });
  // Folded into More, the palette is a submenu: No color, then the highlight colors.
  const rows = markColorRows(target);
  assertEquals(rows.map((row) => row.id), ["none", ...HIGHLIGHT_COLORS]);
  assertEquals(rows[2]?.label, "Yellow");
  assertEquals(highlight.does, { items: rows });
  // A sticky's and a note's edit offer neither. (A shape's offers both: the shapes plugin's test.)
  const sticky = bar([block("s1", "sticky")], { editing: true, text: TEXT_BLOCK_TEXT });
  assert(!sticky.some((section) => section.id.startsWith("edit.textColor")));
});

Deno.test("text color: a field that takes no color dims the controls, saying why", () => {
  const title: EditedText = { field: "title", marks: {} };
  const editing = bar([block("t1", "textBlock")], { editing: true, text: title });
  assertEquals(control(editing, "edit.textColor", "color").enabled, { reason: noFormatHere() });
  assertEquals(control(editing, "edit.highlight", "highlight").state, "none");
  // Before the field is on screen: usable, showing no color.
  const opening = bar([block("t1", "textBlock")], { editing: true, text: null });
  assertEquals(control(opening, "edit.highlight", "highlight").enabled, true);
  assertEquals(control(opening, "edit.highlight", "highlight").markColor?.value, "none");
});

Deno.test("highlight: selected text blocks highlight their whole text at once", () => {
  const plain = block("t1", "textBlock");
  const yellow = block("p1", "textBlock", {
    marks: [{ from: 0, to: 11, mark: "highlight", value: "yellow" }],
  });
  const part = block("t2", "textBlock", {
    marks: [{ from: 0, to: 5, mark: "highlight", value: "yellow" }],
  });
  assertEquals(wholeTextColor([yellow], "highlight"), "yellow");
  assertEquals(wholeTextColor([plain], "highlight"), "none");
  assertEquals(wholeTextColor([part], "highlight"), "mixed");
  assertEquals(wholeTextColor([yellow, plain], "highlight"), "mixed");
  assertEquals(wholeTextColor([], "highlight"), "none");
  // Two runs of two colors covering the whole text are mixed too.
  const two = block("t3", "textBlock", {
    marks: [
      { from: 0, to: 5, mark: "highlight", value: "yellow" },
      { from: 5, to: 11, mark: "highlight", value: "light_blue" },
    ],
  });
  assertEquals(wholeTextColor([two], "highlight"), "mixed");
  // Two text blocks share the section: one change names both.
  const shared = bar([plain, yellow]);
  const highlight = control(shared, "text.highlight", "highlight");
  assertEquals(highlight.state, "mixed");
  const target = highlight.markColor;
  assert(target !== undefined);
  assertEquals(markColorRun(target, "light_green"), {
    command: "board.blocks.format",
    each: [{ ids: ["t1", "p1"], mark: "highlight", value: "light_green" }],
  });
  // A sticky in the selection takes no highlight: the section is not shown.
  assert(!bar([plain, block("s1", "sticky")]).some((section) => section.id === "text.highlight"));
  // Out of an edit, the text block's own Text color stays its style item.
  assert(bar([plain]).some((section) => section.id.startsWith("style.textColor")));
});

Deno.test("highlight: locked and empty blocks are left out, and none left dims it", () => {
  const locked = block("t1", "textBlock", { locked: true });
  const open = block("t2", "textBlock");
  const target = control(bar([locked, open]), "text.highlight", "highlight").markColor;
  assert(target !== undefined);
  assertEquals(markColorRun(target, "yellow").each, [{
    ids: ["t2"],
    mark: "highlight",
    value: "yellow",
  }]);
  const empty = bar([block("t3", "textBlock", { text: "" })]);
  assertEquals(control(empty, "text.highlight", "highlight").enabled, {
    reason: "There is no text to highlight",
  });
  assertEquals(colorSelectionCall([locked], "highlight", "yellow"), null);
  assertEquals(colorSelectionCall([open], "color", null), {
    command: "board.blocks.format",
    input: { ids: ["t2"], mark: "color", value: null },
  });
  // A sticky takes no color mark: nothing to run.
  assertEquals(colorSelectionCall([block("s1", "sticky")], "color", "red"), null);
});

Deno.test("highlight: the sections are registered once, each running a registered command", () => {
  for (const id of ["edit.textColor", "edit.highlight", "text.highlight"]) {
    const section = TOOLBAR_SECTIONS.get(id);
    assert(section !== undefined, id);
    const commands = section.controls.flatMap((entry) => controlCommands(entry));
    assertEquals(commands.length, 1, id);
  }
  assertEquals(TOOLBAR_SECTIONS.get("text.highlight"), TEXT_HIGHLIGHT_SECTION);
  const edit = TOOLBAR_SECTIONS.get("edit.highlight")?.controls[0];
  assert(edit !== undefined);
  assertEquals(controlCommands(edit)[0]?.command, "app.text.color");
});

Deno.test("highlight: hostile: prototype names as ids stay ids", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = PROTOTYPE_WORDS.map((word) => block(word, "textBlock"));
    const target = control(bar(blocks), "text.highlight", "highlight").markColor;
    assert(target !== undefined);
    assertEquals(markColorRun(target, "yellow").each, [{
      ids: [...PROTOTYPE_WORDS],
      mark: "highlight",
      value: "yellow",
    }]);
  });
});

Deno.test("highlight: 10,000 text blocks compose their highlight quickly", () => {
  const blocks = Array.from({ length: 10_000 }, (_, index) =>
    block(`t${index}`, "textBlock", {
      marks: index % 2 === 0 ? [{ from: 0, to: 11, mark: "highlight", value: "yellow" }] : [],
    }));
  // The median of five runs against a limit that grows with the machine's load (#2986).
  const runs: number[] = [];
  let composed = bar(blocks);
  for (let run = 0; run < 5; run++) {
    const started = performance.now();
    composed = bar(blocks);
    runs.push(performance.now() - started);
  }
  assertEquals(control(composed, "text.highlight", "highlight").state, "mixed");
  const took = median(runs);
  assertFasterThan(took, scaledLimit(300), `took ${took.toFixed(1)} ms`);
});

Deno.test("text color: app.text.color reads its color, and refuses what is no color", async () => {
  const { port, log } = recordingPort({ selection: ["t1"] });
  const commands = new PageCommands(port);
  commands.run("app.text.color", { mark: "highlight", value: "yellow" });
  commands.run("app.text.color", { mark: "color", value: "#FFDC5C" });
  commands.run("app.text.color", { mark: "color", value: "#abc" });
  commands.run("app.text.color", { mark: "highlight", value: null });
  assertEquals(log, [
    "color highlight yellow",
    "color color #ffdc5c",
    "color color #aabbcc",
    "color highlight none",
  ]);
  await expectPrototypeUntouched(() => {
    for (
      const value of [...PROTOTYPE_WORDS, "#fff;background:url(x)", "Yellow", "red ", "rgb(0,0,0)"]
    ) {
      assertThrows(
        () => commands.run("app.text.color", { mark: "color", value }),
        PageCommandError,
      );
    }
    for (const mark of [...PROTOTYPE_WORDS, "bold", "link"]) {
      assertThrows(() => commands.run("app.text.color", { mark, value: "red" }), InputError);
    }
  });
  assertThrows(
    () => commands.run("app.text.color", { mark: "color", value: "x".repeat(33) }),
    InputError,
  );
  assertThrows(() => commands.run("app.text.color", { mark: "color" }), InputError);
  assertEquals(log.length, 4, "nothing refused reached the board");
});

/**
 * An edit whose field takes colors (`rich`), logging each verb.
 */
function fakeFormatting(phase: string, rich: boolean): EditFormatting & { log: string[] } {
  const log: string[] = [];
  return {
    phase,
    log,
    toggleMark: () => rich,
    setMark: (mark, value) => {
      if (rich) log.push(`${mark} ${value ?? "none"}`);
      return rich;
    },
    toggleList: () => rich,
    markdown: () => !rich,
  };
}

Deno.test("text color: in an edit the color goes to the field; with none open, to the blocks", () => {
  const text = fakeFormatting("editing", true);
  assert(colorInEdit(text, "highlight", "yellow"));
  assert(colorInEdit(text, "color", null));
  assertEquals(text.log, ["highlight yellow", "color none"]);
  // A sticky's or a note's field takes no color: nothing is set, and the blocks are left alone.
  const sticky = fakeFormatting("editing", false);
  assert(colorInEdit(sticky, "color", "red"));
  assertEquals(sticky.log, []);
  assertEquals(colorInEdit(fakeFormatting("idle", true), "color", "red"), false);
});

/**
 * A text field that takes every mark, as a text block's does.
 */
const TEXT_FIELD = bodyField("text.label", "", {
  marks: ["bold", "italic", "underline", "strike", "link", "color", "highlight"],
});

/**
 * A field's state holding `text` with `marks`, the selection `from` up to `to`, with undo.
 */
function fieldState(text: string, marks: readonly TextMark[], from: number, to = from) {
  return EditorState.create({
    "doc": text,
    selection: EditorSelection.single(from, to),
    extensions: [history(), markExtensions(marks)],
  });
}

Deno.test("text color: a field reads one color, mixed or none over the selection", () => {
  const marks: TextMark[] = [
    { from: 0, to: 5, mark: "color", value: "red" },
    { from: 6, to: 8, mark: "highlight", value: "yellow" },
    { from: 8, to: 11, mark: "highlight", value: "light_blue" },
  ];
  const at = (from: number, to: number) => fieldState("hello world", marks, from, to);
  assertEquals(markValue(at(0, 5), "color", 0, 5), "red");
  assertEquals(markValue(at(0, 5), "color", 3, 8), "mixed");
  assertEquals(markValue(at(0, 5), "color", 6, 11), null);
  assertEquals(markValue(at(0, 5), "highlight", 6, 11), "mixed");
  // At a caret: the run it grows from, as the next typed text takes it.
  assertEquals(markValue(at(5, 5), "color", 5, 5), "red");
  assertEquals(markValue(at(0, 0), "color", 0, 0), null);
  assertEquals(colorState(at(1, 4), "color"), "red");
  const read = editedTextOf(at(1, 4), "text", TEXT_FIELD);
  assertEquals(read.colors, { color: "red", highlight: null });
  // A sticky's field takes no color: none is read.
  const sticky = bodyField("note.textLabel", "", { marks: ["bold"] });
  assertEquals(editedTextOf(at(1, 4), "text", sticky).colors, undefined);
  assert(!sameEditedText(read, { ...read, colors: { color: "blue", highlight: null } }));
  assert(sameEditedText(read, { ...read, colors: { color: "red", highlight: null } }));
});

/**
 * A field's editor holding a real state that tells the link of every change, with the keyboard
 * while `focused` says so.
 */
function liveField(
  link: SessionLink,
  field: EditField,
  start: EditorState,
): { view: FieldView; state: () => EditorState; focused: { now: boolean } } {
  let state = start;
  const focused = { now: true };
  const view: FieldView = {
    get state() {
      return state;
    },
    get hasFocus() {
      return focused.now;
    },
    composing: false,
    dom: {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 20 }),
      isConnected: true,
    },
    focus: () => void (focused.now = true),
    dispatch: (...changes: TransactionSpec[]) => {
      const transaction = state.update(...changes);
      state = transaction.state;
      link.changed(field, {
        transactions: [transaction],
        state,
        selectionSet: transaction.selection !== undefined,
        "docChanged": transaction.docChanged,
        view,
      });
    },
    "posAtCoords": () => 0,
    requestMeasure: () => {},
  };
  return { view, state: () => state, focused };
}

/**
 * An edit's link over a sender that keeps nothing.
 */
function linkFor(text: string): SessionLink {
  const sender = new SessionSender(
    "t1",
    "e-1",
    ["text"],
    { title: "", text, marks: [] },
    {},
    {
      run: () => Promise.resolve({ ok: true, seq: 1 }),
      later: () => () => {},
      seq: () => 0,
      values: () => undefined,
      remote: () => {},
      refused: () => {},
    },
    true,
  );
  return new SessionLink(fakeEditSession({ kind: "textBlock" }), sender, {
    leave: () => {},
    say: () => {},
    toClient: () => null,
    reveal: () => {},
    placed: () => {},
  });
}

Deno.test("text color: a highlight over the selection is one step of the edit's undo", () => {
  const link = linkFor("hello world");
  const field = liveField(link, "text", fieldState("hello world", [], 6, 11));
  link.attach("text", field.view, TEXT_FIELD);
  field.view.dispatch({ selection: EditorSelection.single(6, 11) });
  // The palette took the keyboard: the field it was in is still the one colored.
  field.focused.now = false;
  assert(link.setMark("highlight", "yellow"));
  assertEquals(marksOf(field.state()), [{ from: 6, to: 11, mark: "highlight", value: "yellow" }]);
  assertEquals(link.formats()?.colors?.highlight, "yellow");
  // A second color over part of it replaces the first there.
  field.view.dispatch({ selection: EditorSelection.single(6, 8) });
  assert(link.setMark("highlight", "light_blue"));
  assertEquals(marksOf(field.state()), [
    { from: 6, to: 8, mark: "highlight", value: "light_blue" },
    { from: 8, to: 11, mark: "highlight", value: "yellow" },
  ]);
  // Each is one undo step.
  undo({ state: field.state(), dispatch: (transaction) => field.view.dispatch(transaction) });
  assertEquals(marksOf(field.state()), [{ from: 6, to: 11, mark: "highlight", value: "yellow" }]);
  undo({ state: field.state(), dispatch: (transaction) => field.view.dispatch(transaction) });
  assertEquals(marksOf(field.state()), []);
  link.close();
  assertEquals(link.setMark("color", "red"), false, "a closed edit sets nothing");
});

Deno.test("text color: at a caret the color goes on the text typed next", () => {
  const link = linkFor("hello");
  const field = liveField(link, "text", fieldState("hello", [], 5));
  link.attach("text", field.view, TEXT_FIELD);
  field.view.dispatch({ selection: EditorSelection.single(5) });
  assert(link.setMark("color", "red"));
  assertEquals(link.formats()?.colors?.color, "red");
  field.view.dispatch({ changes: { from: 5, insert: " you" }, userEvent: "input.type" });
  assertEquals(marksOf(field.state()), [{ from: 5, to: 9, mark: "color", value: "red" }]);
  // No color at the caret: what is typed next is plain again.
  assert(link.setMark("color", null));
  field.view.dispatch({ changes: { from: 9, insert: "!" }, userEvent: "input.type" });
  assertEquals(marksOf(field.state()), [{ from: 5, to: 9, mark: "color", value: "red" }]);
  link.close();
});

Deno.test("text color: a field that takes no color is left as it was", () => {
  const link = linkFor("hello");
  const field = liveField(link, "text", fieldState("hello", [], 0, 5));
  link.attach("text", field.view, bodyField("note.textLabel", "", { marks: ["bold"] }));
  field.view.dispatch({ selection: EditorSelection.single(0, 5) });
  assertEquals(link.setMark("highlight", "yellow"), false);
  assertEquals(marksOf(field.state()), []);
  link.close();
});
