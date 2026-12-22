/**
 * @module
 * How a Mermaid diagram's source looks in its editor (#1412): the code font, numbered lines (the
 * problems are named by line), the parts Mermaid gives a meaning colored with the kit's syntax
 * colors (`sourceTokens.ts`), and the problem Mermaid found marked where it is: its line tinted
 * and the character at its column underlined in the error color. The colors are drawn only for
 * the lines on screen, so a keystroke in a source of thousands of lines stays inside a frame. The
 * mark is placed by `markProblem` when a drawing ends and moves with the text typed after it.
 * Brought in on the first edit, with CodeMirror's view (ADR-0167).
 */
import type { DiagramProblem } from "@notorious/app/plugin";
import {
  Decoration,
  type DecorationSet,
  type EditorState,
  EditorView,
  type Extension,
  lineNumbers,
  RangeSetBuilder,
  StateEffect,
  StateField,
  ViewPlugin,
  type ViewUpdate,
} from "@notorious/app/fieldEditor";
import { problemSpan } from "./problemPlace.ts";
import { type SourceTokenKind, sourceTokens } from "./sourceTokens.ts";

/**
 * The look of each kind of colored part.
 */
const TOKEN_LOOKS: Readonly<Record<SourceTokenKind, Decoration>> = Object.freeze({
  comment: Decoration.mark({ class: "notorious-mermaid-comment" }),
  directive: Decoration.mark({ class: "notorious-mermaid-directive" }),
  keyword: Decoration.mark({ class: "notorious-mermaid-keyword" }),
  arrow: Decoration.mark({ class: "notorious-mermaid-arrow" }),
  string: Decoration.mark({ class: "notorious-mermaid-string" }),
});

/**
 * The colored parts of the lines on screen.
 */
function coloredParts(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    let at = from;
    while (at <= to) {
      const line = view.state.doc.lineAt(at);
      for (const token of sourceTokens(line.text)) {
        builder.add(line.from + token.from, line.from + token.to, TOKEN_LOOKS[token.kind]);
      }
      at = line.to + 1;
    }
  }
  return builder.finish();
}

/**
 * Colors the lines on screen again when the text or what is on screen changes.
 */
const COLORS = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = coloredParts(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = coloredParts(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/**
 * Places the problem Mermaid found, or takes the mark away with null.
 */
const SET_PROBLEM = StateEffect.define<Pick<DiagramProblem, "line" | "column"> | null>();

/**
 * The tint of a problem's line.
 */
const PROBLEM_LINE = Decoration.line({ class: "notorious-mermaid-problem-line" });

/**
 * The underline of the character at a problem's column.
 */
const PROBLEM_AT = Decoration.mark({ class: "notorious-mermaid-problem-at" });

/**
 * The mark of a problem in `state`, or none.
 */
function problemMarks(
  state: EditorState,
  problem: Pick<DiagramProblem, "line" | "column"> | null,
): DecorationSet {
  const span = problem === null ? null : problemSpan(state.doc, problem);
  if (span === null) return Decoration.none;
  const builder = new RangeSetBuilder<Decoration>();
  builder.add(span.lineStart, span.lineStart, PROBLEM_LINE);
  if (span.mark !== null && span.mark.to > span.mark.from) {
    builder.add(span.mark.from, span.mark.to, PROBLEM_AT);
  }
  return builder.finish();
}

/**
 * The problem's mark, moved with every change typed after it was placed.
 */
const PROBLEM = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = marks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(SET_PROBLEM)) next = problemMarks(transaction.state, effect.value);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Marks `problem` in the source `view` shows, or takes the mark away with null.
 */
export function markProblem(
  view: Pick<EditorView, "dispatch">,
  problem: Pick<DiagramProblem, "line" | "column"> | null,
): void {
  view.dispatch({ effects: SET_PROBLEM.of(problem) });
}

/**
 * The editor's look: the code font at its size, the gutter of line numbers, the colors and the
 * problem's mark, drawn with the kit's own syntax and error colors.
 */
const THEME = EditorView.theme({
  "&": { height: "100%", background: "transparent", color: "inherit" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    fontSize: "13px",
    lineHeight: "1.5",
    overflow: "auto",
  },
  ".cm-content": { caretColor: "currentColor", padding: "6px 0" },
  ".cm-gutters": {
    background: "transparent",
    color: "var(--subtle-foreground)",
    border: "none",
    borderRight: "1px solid transparent",
  },
  // The source holding the keyboard is the pane being edited: its gutter is edged in the color
  // of the board's selection outline around it (#1540).
  "&.cm-focused .cm-gutters": { borderRightColor: "var(--selection)" },
  ".notorious-mermaid-comment": { color: "var(--hl-comment)", fontStyle: "italic" },
  ".notorious-mermaid-directive": { color: "var(--hl-function)" },
  ".notorious-mermaid-keyword": { color: "var(--hl-keyword)", fontWeight: "600" },
  ".notorious-mermaid-arrow": { color: "var(--hl-operator)" },
  ".notorious-mermaid-string": { color: "var(--hl-string)" },
  ".notorious-mermaid-problem-line": { background: "var(--danger-soft)" },
  ".notorious-mermaid-problem-at": {
    textDecoration: "underline wavy var(--hl-error)",
    textUnderlineOffset: "3px",
  },
});

/**
 * Every extension of a Mermaid source's field beside the shared ones, made once.
 */
export const SOURCE_LOOK: Extension = [lineNumbers(), COLORS, PROBLEM, THEME];
