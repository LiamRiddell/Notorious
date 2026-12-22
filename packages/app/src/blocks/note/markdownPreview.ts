/**
 * @module
 * A note's live preview while it is edited (#1742, note.md section 18 item 3): the line the caret
 * is on shows its Markdown source, and every other line stays rendered, its markers hidden and its
 * bold, italic, strike, code and links drawn as marks, a quote with its rule and a divider as a
 * rule. The text is never changed: a marker is hidden by a replace decoration that the caret skips
 * as one step, so it comes back when the caret reaches its line. The one parser of
 * `@notorious/model` (ADR-0463) says what each line is, and the markers are the characters of the
 * source that the rendered words leave out, found by matching the words back onto the source.
 * Only the lines on screen are read, each at most once for its text.
 *
 * ```mermaid
 * flowchart LR
 *   LINE["A line off the caret"] --> PARSE["parseMarkdownLine: kind, runs"]
 *   PARSE --> ALIGN["Words matched back onto the source"]
 *   ALIGN --> HIDE["Markers: replace decorations, atomic"]
 *   ALIGN --> MARKS["Runs: bold, italic, strike, code, link marks"]
 *   PARSE --> RULE["Quote and divider: a line class"]
 *   CARET["The caret's line"] -->|"left as typed"| SOURCE["Markdown source"]
 * ```
 */
import { type Extension, type Range } from "@codemirror/state";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { type MarkdownLine, parseMarkdownLine, readsAsExpression } from "@notorious/model/blocks";
import { Decoration, EditorView, ViewPlugin } from "../shared/codemirrorView.ts";

/**
 * A mark a rendered run carries.
 */
export type PreviewMarkName = "bold" | "italic" | "strike" | "code" | "link";

/**
 * A stretch of a line's source, counted from the line's start.
 */
export interface PreviewRange {
  readonly from: number;
  readonly to: number;
}

/**
 * A rendered run: its stretch of the source and the mark it carries.
 */
export interface PreviewMark extends PreviewRange {
  readonly mark: PreviewMarkName;
}

/**
 * What a line off the caret shows: the stretches of its source that are hidden, the marks over the
 * rest, and the line's own class when it is a heading, a quote or a divider.
 */
export interface LinePreview {
  readonly hide: readonly PreviewRange[];
  readonly marks: readonly PreviewMark[];
  readonly line: "heading1" | "heading2" | "heading3" | "quote" | "divider" | null;
}

/**
 * The most lines kept in the cache before it starts again.
 */
const CACHE_LIMIT = 2_000;

/**
 * The previews read, by line text; `null` is a line that is shown as typed.
 */
const READ = new Map<string, LinePreview | null>();

/**
 * Adds `range` to `hide`, joined to the one before when they touch.
 */
function hideRange(hide: PreviewRange[], from: number, to: number): void {
  if (to <= from) return;
  const last = hide[hide.length - 1];
  if (last !== undefined && last.to === from) hide[hide.length - 1] = { from: last.from, to };
  else hide.push({ from, to });
}

/**
 * The marks a run carries.
 */
function marksOfRun(run: MarkdownLine["runs"][number]): PreviewMarkName[] {
  const names: PreviewMarkName[] = [];
  if (run.bold) names.push("bold");
  if (run.italic) names.push("italic");
  if (run.strike) names.push("strike");
  if (run.code) names.push("code");
  if (run.href !== null) names.push("link");
  return names;
}

/**
 * Matches the rendered words of `runs` back onto `source` from `start`, each word's characters
 * found in order. What the match steps over is a marker, hidden; each run's stretch carries its
 * marks. Null when the words are not found in order, so the line stays as typed.
 */
function alignRuns(
  source: string,
  start: number,
  runs: MarkdownLine["runs"],
  hide: PreviewRange[],
): PreviewMark[] | null {
  const marks: PreviewMark[] = [];
  let at = start;
  for (const run of runs) {
    let first = -1;
    for (const character of run.text) {
      const found = source.indexOf(character, at);
      if (found === -1) return null;
      hideRange(hide, at, found);
      if (first === -1) first = found;
      at = found + character.length;
    }
    if (first !== -1) {
      for (const mark of marksOfRun(run)) marks.push({ from: first, to: at, mark });
    }
  }
  // The closing markers after the last word.
  hideRange(hide, at, source.length);
  return marks;
}

/**
 * What a line of a note looks like off the caret, or null for a line shown as typed: a sum (the
 * card draws it with Solve's colors), and a line whose words are not found in its source.
 */
export function previewOf(source: string): LinePreview | null {
  const known = READ.get(source);
  if (known !== undefined) return known;
  const read = readPreview(source);
  if (READ.size >= CACHE_LIMIT) READ.clear();
  READ.set(source, read);
  return read;
}

/**
 * The line class of each heading level, 1 to 3.
 */
const HEADING_LINES = ["heading1", "heading2", "heading3"] as const;

/**
 * Reads the preview of one line without the cache.
 */
function readPreview(source: string): LinePreview | null {
  if (readsAsExpression(source)) return null;
  const parsed = parseMarkdownLine(source);
  if (parsed.kind === "blank") return null;
  const hide: PreviewRange[] = [];
  if (parsed.kind === "divider") {
    return { hide: [{ from: 0, to: source.length }], marks: [], line: "divider" };
  }
  // A heading's and a quote's markers are hidden; a list item's bullet and a task's box are the
  // editor's own drawings, which stay.
  const hidesPrefix = parsed.kind === "heading" || parsed.kind === "quote";
  if (hidesPrefix) hideRange(hide, 0, parsed.start);
  const marks = alignRuns(source, parsed.start, parsed.runs, hide);
  if (marks === null) return null;
  const line = parsed.kind === "heading"
    ? HEADING_LINES[Math.max(1, parsed.level) - 1] ?? "heading1"
    : parsed.kind === "quote"
    ? "quote"
    : null;
  if (hide.length === 0 && marks.length === 0 && line === null) return null;
  return { hide, marks, line };
}

/**
 * The decorations, made once each: a class for every mark and line kind, and the hidden marker.
 */
const MARK_DECORATIONS: Readonly<Record<PreviewMarkName, Decoration>> = Object.freeze({
  bold: Decoration.mark({ class: "notorious-md-bold" }),
  italic: Decoration.mark({ class: "notorious-md-italic" }),
  strike: Decoration.mark({ class: "notorious-md-strike" }),
  code: Decoration.mark({ class: "notorious-md-code" }),
  link: Decoration.mark({ class: "notorious-md-link" }),
});

/**
 * The class of each line kind.
 */
const LINE_DECORATIONS: Readonly<Record<NonNullable<LinePreview["line"]>, Decoration>> = Object
  .freeze({
    heading1: Decoration.line({ class: "notorious-md-heading1" }),
    heading2: Decoration.line({ class: "notorious-md-heading2" }),
    heading3: Decoration.line({ class: "notorious-md-heading3" }),
    quote: Decoration.line({ class: "notorious-md-quote" }),
    divider: Decoration.line({ class: "notorious-md-divider" }),
  });

/**
 * The marker decoration: nothing is drawn in its place.
 */
const HIDDEN: Decoration = Decoration.replace({});

/**
 * The decorations of the lines on screen, and the markers among them (which the caret steps over).
 */
export interface PreviewDecorations {
  readonly all: DecorationSet;
  readonly hidden: DecorationSet;
}

/**
 * The numbers of the lines the selection touches: shown as typed.
 */
function selectedLines(view: EditorView): Set<number> {
  const touched = new Set<number>();
  for (const range of view.state.selection.ranges) {
    const first = view.state.doc.lineAt(range.from).number;
    const last = view.state.doc.lineAt(range.to).number;
    for (let number = first; number <= last; number++) touched.add(number);
  }
  return touched;
}

/**
 * The decorations of every line on screen that is off the selection.
 */
export function previewDecorations(view: EditorView): PreviewDecorations {
  const all: Range<Decoration>[] = [];
  const hidden: Range<Decoration>[] = [];
  const typed = selectedLines(view);
  let last = 0;
  // Only the lines on screen are read; a line two visible ranges share is read once.
  for (const range of view.visibleRanges) {
    for (let position = range.from; position <= range.to;) {
      const line = view.state.doc.lineAt(position);
      position = line.to + 1;
      if (line.number <= last || typed.has(line.number)) continue;
      last = line.number;
      const preview = previewOf(line.text);
      if (preview === null) continue;
      // The line's own class, then its marks, then the markers it hides, each kept apart so the
      // caret steps over a hidden marker as one.
      if (preview.line !== null) all.push(LINE_DECORATIONS[preview.line].range(line.from));
      for (const mark of preview.marks) {
        all.push(MARK_DECORATIONS[mark.mark].range(line.from + mark.from, line.from + mark.to));
      }
      for (const span of preview.hide) {
        const replace = HIDDEN.range(line.from + span.from, line.from + span.to);
        all.push(replace);
        hidden.push(replace);
      }
    }
  }
  return { all: Decoration.set(all, true), hidden: Decoration.set(hidden, true) };
}

/**
 * The live preview as a CodeMirror extension: it draws again when the text changes, when the view
 * scrolls and when the selection moves, so the caret's line is the one shown as typed.
 */
export function markdownPreview(): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: PreviewDecorations;
      constructor(view: EditorView) {
        this.decorations = previewDecorations(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || update.selectionSet) {
          this.decorations = previewDecorations(update.view);
        }
      }
    },
    {
      decorations: (value) => value.decorations.all,
      provide: (self) =>
        EditorView.atomicRanges.of((view) =>
          view.plugin(self)?.decorations.hidden ?? Decoration.none
        ),
    },
  );
  return plugin;
}
