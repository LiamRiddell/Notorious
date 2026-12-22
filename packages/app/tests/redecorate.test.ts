/**
 * @module
 * A keystroke in a note decorates the line it touched and no other (`redecorate` in
 * noteDecorations.ts, #1502): after any change that keeps the number of lines, the decorations it
 * gives are the very ones a whole decoration of the note gives, with a result at the end of the
 * lines worked out as the Solve plugin draws one. Boundary: a change at a line's
 * start and end, an empty line, a change that empties a line, two changes at once. Hostile:
 * 3,000 random single-line edits of a 40 line note, prototype words and markup as text, a note
 * of 400 lines decorated again for one key inside a keystroke's budget.
 */
import { assert, assertEquals } from "@std/assert";
import { ChangeSet, EditorState, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, WidgetType } from "@codemirror/view";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { decorateLines, redecorate, type ScreenLine } from "../src/blocks/note/noteDecorations.ts";
import { KitColors } from "../src/blocks/note/kitColors.ts";
import type { NoteLines } from "../src/blocks/shared/notePart.ts";
import type { LineResult } from "../src/blocks/shared/contract.ts";

/**
 * Every line of `document`, as an editor that shows the whole note holds them.
 */
function screenOf(document: Text): ScreenLine[] {
  const lines: ScreenLine[] = [];
  for (let number = 1; number <= document.lines; number++) {
    const { from, text } = document.line(number);
    lines.push({ from, text, number });
  }
  return lines;
}

/**
 * A set's decorations as plain lines of text: where each is and what it is.
 */
function described(set: DecorationSet): string[] {
  const out: string[] = [];
  for (const cursor = set.iter(); cursor.value !== null; cursor.next()) {
    const specification: unknown = cursor.value.spec;
    const widget: unknown = typeof specification === "object" && specification !== null
      ? Reflect.get(specification, "widget")
      : undefined;
    const result: unknown = typeof widget === "object" && widget !== null
      ? Reflect.get(widget, "result")
      : undefined;
    const label = result === undefined
      ? JSON.stringify(
        specification,
        (_key, value: unknown) => typeof value === "function" ? "fn" : value,
      )
      : `result ${JSON.stringify(result)}`;
    out.push(`${cursor.from}-${cursor.to} ${label}`);
  }
  return out;
}

/**
 * The note the tests edit: names, sums, prose, a heading, a list item and an empty line.
 */
function note(lines = 40): string {
  const text: string[] = [];
  for (let line = 0; line < lines; line++) {
    if (line === 0) text.push("# Trip");
    else if (line % 7 === 3) text.push("");
    else if (line % 7 === 5) text.push("- Book item before Friday");
    else if (line % 2 === 0) text.push(`item${line} = ${line} * 2 GBP`);
    else text.push(`item${line - 1} + ${line} GBP`);
  }
  return text.join("\n");
}

/**
 * Answers for the first lines of a note, as Solve gives them.
 */
function answers(count: number) {
  return Array.from({ length: count }, (_, line) => ({ line, text: `${line * 2}`, error: false }));
}

/**
 * A result drawn at a line's end, as the Solve plugin's widget holds one.
 */
class ResultMark extends WidgetType {
  constructor(readonly result: LineResult) {
    super();
  }
  override eq(other: ResultMark): boolean {
    return other.result.text === this.result.text && other.result.error === this.result.error;
  }
  toDOM(): HTMLElement {
    throw new TypeError("the test draws no element");
  }
}

/**
 * The lines of `text` with `results` at the end of each line still reading as worked out, and
 * the kit's colors, as the note's editor draws them.
 */
function answeredLines(text: string, results: readonly LineResult[]): NoteLines {
  const worked = text.split(/\r?\n/);
  const byLine = new Map(results.map((result) => [result.line, result]));
  const kit = new KitColors();
  return {
    answer: (index, line) => {
      const result = byLine.get(index);
      return result !== undefined && worked[index] === line
        ? Decoration.widget({ widget: new ResultMark(result), side: 1 })
        : undefined;
    },
    colorsOf: (line) => kit.colorsOf(line),
  };
}

/**
 * Applies `change` to `text` and checks that decorating only what it touched gives what
 * decorating the whole new text gives, answers and Solve's parts included.
 */
function checkSame(text: string, change: (state: EditorState) => ChangeSet): void {
  const state = EditorState.create({ doc: text });
  const lines = answeredLines(text, answers(30));
  const before = decorateLines(screenOf(state.doc), lines);
  const set = change(state);
  const next = state.update({ changes: set }).state;
  assertEquals(next.doc.lines, state.doc.lines, "the change keeps the number of lines");
  const incremental = redecorate(before, set, next.doc, lines);
  const whole = decorateLines(screenOf(next.doc), lines);
  assertEquals(described(incremental), described(whole));
}

Deno.test("redecorate: a character typed anywhere decorates as the whole note does", () => {
  const text = note();
  for (const where of [0, 1, 6, 7, 20, 100, text.length - 1, text.length]) {
    checkSame(text, (state) => ChangeSet.of({ from: where, insert: "4" }, state.doc.length));
  }
});

Deno.test("redecorate: a change at the start and the end of a line, and one that empties a line", () => {
  const text = note();
  const state = EditorState.create({ doc: text });
  for (let number = 1; number <= state.doc.lines; number++) {
    const { from, to } = state.doc.line(number);
    const length = state.doc.length;
    checkSame(text, () => ChangeSet.of({ from, insert: "x" }, length));
    checkSame(text, () => ChangeSet.of({ from: to, insert: "9" }, length));
    checkSame(text, () => ChangeSet.of({ from, to, insert: "" }, length));
    checkSame(text, () => ChangeSet.of({ from, to, insert: "2 * 3 =" }, length));
  }
});

Deno.test("redecorate: two changes in one transaction, far apart, are both decorated again", () => {
  const text = note();
  const state = EditorState.create({ doc: text });
  const first = state.doc.line(4);
  const second = state.doc.line(30);
  checkSame(text, () =>
    ChangeSet.of([
      { from: first.to, insert: "1" },
      { from: second.from, to: second.to, insert: "# Heading" },
    ], state.doc.length));
});

Deno.test("redecorate: hostile: 3,000 random edits of a 40 line note never differ from a whole decoration", () => {
  let seed = 12_345;
  const next = (bound: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed % bound;
  };
  const keys = [" ", "1", "2", "=", "+", "*", "x", "G", "#", "-", "\t", "é", "‮", "<"];
  let text = note();
  for (let edit = 0; edit < 3_000; edit++) {
    const state = EditorState.create({ doc: text });
    const line = state.doc.line(1 + next(state.doc.lines));
    const from = line.from + next(line.length + 1);
    const to = Math.min(line.to, from + (next(3) === 0 ? next(4) : 0));
    const insert = next(5) === 0 ? "" : keys[next(keys.length)] ?? "";
    const set = ChangeSet.of({ from, to, insert }, state.doc.length);
    checkSame(text, () => set);
    text = state.update({ changes: set }).state.doc.toString();
  }
});

Deno.test("redecorate: hostile: prototype words and markup typed into a line decorate as text", () => {
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    if (word.includes("\n") || word.includes("\r")) continue;
    checkSame(
      note(),
      (state) => ChangeSet.of({ from: state.doc.line(5).to, insert: word }, state.doc.length),
    );
  }
});

Deno.test("redecorate: a line off the screen is left undecorated, as a whole decoration leaves it", () => {
  const text = note();
  const state = EditorState.create({ doc: text });
  const lines = answeredLines(text, answers(30));
  const visible = (line: ScreenLine) => line.number <= 10;
  const before = decorateLines(screenOf(state.doc).filter(visible), lines);
  const set = ChangeSet.of({ from: state.doc.line(20).to, insert: "9" }, state.doc.length);
  const next = state.update({ changes: set }).state;
  const incremental = redecorate(before, set, next.doc, lines, visible);
  assertEquals(described(incremental), described(before.map(set)));
});

Deno.test("redecorate: a keystroke in a note of 400 lines is decorated inside a fraction of a frame", () => {
  const text = note(400);
  const state = EditorState.create({ doc: text });
  const lines = answeredLines(text, answers(400));
  const before = decorateLines(screenOf(state.doc), lines);
  const line = state.doc.line(200);
  const change = ChangeSet.of({ from: line.to, insert: "1" }, state.doc.length);
  const next = state.update({ changes: change }).state;
  // Warm the colors of the lines, as a note being edited has them.
  redecorate(before, change, next.doc, lines);
  const started = performance.now();
  for (let key = 0; key < 100; key++) redecorate(before, change, next.doc, lines);
  const each = (performance.now() - started) / 100;
  assert(each < 1, `${each} ms a key`);
});
