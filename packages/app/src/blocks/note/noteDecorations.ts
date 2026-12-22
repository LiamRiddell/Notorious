/**
 * @module
 * How a note's lines are drawn while it is edited: each line's look (a heading, an expression or
 * prose), a list item's bullet, the colors of an expression's parts and what sits at a line's end.
 * The colors and the end come from the note's `NoteLines`: the kit's own tokenizer and nothing at
 * the end while Solve is off, and Solve's categories and each line's result while the Solve plugin
 * is on (`@notorious/plugin-solve`, #1544), so the note's own drawing never does Solve work. Only
 * the lines on screen are drawn, and a keystroke that keeps the number of lines draws only the
 * lines it touched, so a keystroke in a 2,000 line note stays inside a frame (#1502).
 *
 * ```mermaid
 * flowchart LR
 *   LINE["A line on screen"] --> LOOK["lineLook: heading, expression or prose"]
 *   LINE --> BULLET["A list item's bullet"]
 *   LINES["NoteLines: the kit's, or Solve's"] -->|"colorsOf"| COLORS["The expression's colors"]
 *   LINES -->|"answer"| END["What sits at the line's end"]
 *   LINES -->|"shown, redraw"| AGAIN["Drawn again as answers come"]
 * ```
 */
import {
  type ChangeSet,
  type Extension,
  type Range,
  RangeSetBuilder,
  StateEffect,
  type Text,
} from "@codemirror/state";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { markdownItem, readsAsExpression, readsAsUnfinished } from "@notorious/model/blocks";
import { Decoration, type EditorView, ViewPlugin } from "../shared/codemirrorView.ts";
import { EXPRESSION_LINE_ATTRIBUTES } from "../shared/spellCheck.ts";
import type { NoteLines, OpenNoteLines } from "../shared/notePart.ts";
import { KitColors } from "./kitColors.ts";
import { bulletDecoration, checkDecoration } from "./markdownListEditing.ts";

/**
 * How a line of a note is shown while it is edited.
 */
export type LineLook = "heading" | "expression" | "prose";

/**
 * A line's look: `#` starts a heading, a line Solve answered is an expression, the rest prose
 * (#3938), as the card and the canvas draw it, so a line keeps its face while it is edited
 * (#1875). A line Solve has not worked out yet (`settled` is false: it was just typed) that holds
 * a digit, an operator or a currency sign is shown as an expression too, since it is most likely
 * one being typed; once Solve has worked it out and gave it no result it is prose, unless it stops
 * short (`12 *`), which keeps its face until it is finished. A list item's marker is no operator
 * (#170).
 */
export function lineLook(text: string, answered: boolean, settled = true): LineLook {
  if (/^\s*#/.test(text)) return "heading";
  if (answered) return "expression";
  return (settled ? readsAsUnfinished(text) : readsAsExpression(text)) ? "expression" : "prose";
}

/**
 * Each look's line decoration, made once: its class, and for an expression the attribute that
 * keeps the browser's spell check off it, since its names, units and numbers are no
 * dictionary's words (#212).
 */
export const LINE_DECORATIONS: Readonly<Record<LineLook, Decoration>> = Object.freeze({
  heading: Decoration.line({ class: "notorious-line-heading" }),
  expression: Decoration.line({
    class: "notorious-line-expression",
    attributes: { ...EXPRESSION_LINE_ATTRIBUTES },
  }),
  prose: Decoration.line({ class: "notorious-line-prose" }),
});

/**
 * The mark for each color, made once: the same mark object for every part of a color, so
 * CodeMirror finds a line it draws again unchanged without comparing the marks' fields.
 */
const MARKS = new Map<string, Decoration>();

/**
 * The mark that colors a part `color`.
 */
function markOf(color: string): Decoration {
  let mark = MARKS.get(color);
  if (mark === undefined) {
    mark = Decoration.mark({ class: `nui-hl-${color}` });
    MARKS.set(color, mark);
  }
  return mark;
}

/**
 * Takes the decorations of a line one at a time, in the order of their places.
 */
type PutDecoration = (from: number, to: number, decoration: Decoration) => void;

/**
 * A line on screen: where it starts in the note, its text and its number (from 1).
 */
export interface ScreenLine {
  readonly from: number;
  readonly text: string;
  readonly number: number;
}

/**
 * The decorations of one line: its look, its colors and what sits at its end.
 */
function decorateLine(put: PutDecoration, line: ScreenLine, lines: NoteLines): void {
  const answer = lines.answer(line.number - 1, line.text);
  const look = lineLook(
    line.text,
    answer !== undefined,
    lines.settled?.(line.number - 1, line.text) ?? true,
  );
  put(line.from, line.from, LINE_DECORATIONS[look]);
  // A list item's bullet is drawn over its marker, and the line is read from after it (#170).
  // A task item's box is drawn over its `- [ ]`, and the line is read from after it (#1740).
  const task = checkDecoration(line.text);
  const item = task === null ? markdownItem(line.text) : null;
  const bullet = item === null ? null : bulletDecoration(item);
  if (task !== null) put(line.from + task.from, line.from + task.to, task.box);
  if (item !== null && bullet !== null) {
    put(line.from + item.marker, line.from + item.marker + 1, bullet);
  }
  const start = task?.text ?? item?.text ?? 0;
  if (look === "expression") {
    for (const span of lines.colorsOf(line.text)) {
      if (span.from < start) continue;
      put(line.from + span.from, line.from + span.to, markOf(span.color));
    }
  }
  if (answer !== undefined) {
    const end = line.from + line.text.length;
    put(end, end, answer);
  }
}

/**
 * Each line on screen once, as it reads now.
 */
function* linesOnScreen(view: EditorView): Generator<ScreenLine> {
  let last = 0;
  for (const range of view.visibleRanges) {
    for (let position = range.from; position <= range.to;) {
      const line = view.state.doc.lineAt(position);
      // A line two visible ranges share is given once.
      if (line.number > last) yield line;
      last = line.number;
      position = line.to + 1;
    }
  }
}

/**
 * The decorations of `screen`'s lines.
 */
export function decorateLines(screen: Iterable<ScreenLine>, lines: NoteLines): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const put: PutDecoration = (from, to, decoration) => builder.add(from, to, decoration);
  for (const line of screen) decorateLine(put, line, lines);
  return builder.finish();
}

/**
 * The decorations after a change that left the note with the same number of lines: the ones
 * before, moved through `changes`, with only the lines the change touched (and `onScreen` holds)
 * decorated again (#1502). A line's decorations hang on its own text, its number and what
 * `lines` says of it, and none of those moved for a line the change did not touch, so a keystroke
 * in a note of 400 lines decorates one line, not 400. A change that adds or takes away a line
 * moves the lines under it, whose answers are paired by number, and is decorated whole.
 */
export function redecorate(
  previous: DecorationSet,
  changes: ChangeSet,
  document: Text,
  lines: NoteLines,
  onScreen: (line: ScreenLine) => boolean = () => true,
): DecorationSet {
  // The lines the change touched, in the note as it reads now.
  const touched = new Set<number>();
  changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    const last = document.lineAt(Math.min(toB, document.length)).number;
    const first = document.lineAt(Math.min(fromB, document.length)).number;
    for (let number = first; number <= last; number++) {
      touched.add(number);
    }
  });
  // The rest keep their decorations, moved; each touched line is decorated again.
  let decorations = previous.map(changes);
  for (const number of touched) {
    const { from, text } = document.line(number);
    const line: ScreenLine = { from, text, number };
    const fresh: Range<Decoration>[] = [];
    if (onScreen(line)) {
      decorateLine((at, to, decoration) => fresh.push(decoration.range(at, to)), line, lines);
    }
    decorations = decorations.update({
      add: fresh,
      filter: () => false,
      filterFrom: from,
      filterTo: from + text.length,
    });
  }
  return decorations;
}

/**
 * Tells the drawing that what `NoteLines` says changed, with no change to the text.
 */
const REDRAW = StateEffect.define<null>();

/**
 * Whether an update asks for the lines to be drawn again.
 */
function redrawn(update: ViewUpdate): boolean {
  return update.transactions.some((transaction) =>
    transaction.effects.some((effect) => effect.is(REDRAW))
  );
}

/**
 * Whether an update left the note with the number of lines it had.
 */
function sameLines(update: ViewUpdate): boolean {
  return update.startState.doc.lines === update.state.doc.lines;
}

/**
 * The kit's colors and nothing at a line's end: a note's lines while no plugin draws them.
 */
export const KIT_LINES: OpenNoteLines = (): NoteLines => {
  const kit = new KitColors();
  return { answer: () => undefined, colorsOf: (text) => kit.colorsOf(text) };
};

/**
 * The note's drawing as a CodeMirror extension, from the `NoteLines` that `open` makes for the
 * field: it draws again when the text changes, when the view scrolls and when the lines ask for
 * it, and tells the lines which are on screen after each draw.
 */
export function noteDecorations(open: OpenNoteLines): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      readonly lines: NoteLines;
      constructor(view: EditorView) {
        // A redraw is asked from outside an update of the view: an answer reaching the page.
        this.lines = open(() => view.dispatch({ effects: REDRAW.of(null) }));
        this.decorations = decorateLines(linesOnScreen(view), this.lines);
        this.lines.shown?.(linesOnScreen(view));
      }
      update(update: ViewUpdate) {
        if (update.docChanged && !update.viewportChanged && !redrawn(update) && sameLines(update)) {
          // Typing in a line: only the lines the change touched are decorated again.
          const visible = update.view.visibleRanges;
          this.decorations = redecorate(
            this.decorations,
            update.changes,
            update.state.doc,
            this.lines,
            (line) =>
              visible.some((range) =>
                line.from <= range.to && line.from + line.text.length >= range.from
              ),
          );
          this.lines.shown?.(linesOnScreen(update.view));
        } else if (update.docChanged || update.viewportChanged || redrawn(update)) {
          this.decorations = decorateLines(linesOnScreen(update.view), this.lines);
          this.lines.shown?.(linesOnScreen(update.view));
        }
      }
      destroy() {
        this.lines.close?.();
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}
