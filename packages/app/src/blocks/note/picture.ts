/**
 * @module
 * A note read for a picture of the board as its card draws it (#1227): the rows the card's
 * `noteRows` gives (headings, prose, and each expression with its result or its error), each
 * expression cut into the pieces the kit's tokenizer colors (ADR-0164), the title or its
 * placeholder, the Total strip and a folded note's answer, and the kit's icons as path data. The
 * board preview, Copy as image, the Frames panel's pictures and an agent's picture paint it
 * through the canvas's `paintNote`, so each holds the answers the screen shows. A note is read
 * only when the painter reaches it, and only the rows its card has room for.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["The note, its results and Total"] --> ROWS["noteRows"]
 *   ROWS --> PIECES["kitSpans, linePieces: the kit's colors"]
 *   ROWS --> TOTAL["shownTotal, foldedSummary"]
 *   PIECES & TOTAL --> PAINTED["PaintedNote"]
 * ```
 */
import { foldedSummary, foldedTitle, markdownPlainText, NOTE } from "@notorious/model/blocks";
import { iconPath } from "@notorious/ui";
import type { PaintedNote, PaintedNoteRow, SceneBlock } from "@notorious/canvas";
import type { LineResult } from "../shared/contract.ts";
import { noteTotalLabel, untitledNote } from "../shared/cardWords.ts";
import { itemMarker, type NoteRow, noteRows, shownTotal } from "./noteRows.ts";
import { kitSpans, linePieces } from "./kitColors.ts";

/**
 * A note's Solve results and the Total its worker worked out, as the scene holds them.
 */
export interface SolvedNote {
  readonly results: readonly LineResult[];
  readonly total?: string;
}

/**
 * The words a note's card says that its text does not hold, in the language shown.
 */
export interface NoteWords {
  /**
   * What an empty title reads as.
   */
  readonly untitled: string;
  /**
   * The Total strip's label.
   */
  readonly total: string;
}

/**
 * The height of the smallest row a card draws, in board units, from which the rows a card has
 * room for are counted.
 */
const SMALLEST_ROW = 24;

/**
 * The kit's icons a note's card draws: a Solve note's, a text note's, and a line's alert.
 */
const ICONS = Object.freeze({
  solve: iconPath("calculator") ?? undefined,
  text: iconPath("notepad-text") ?? undefined,
  alert: iconPath("circle-alert") ?? undefined,
});

/**
 * The ballot box characters a task item's box is painted as: checked and open.
 */
const CHECKED_BOX = String.fromCodePoint(0x2611);
const OPEN_BOX = String.fromCodePoint(0x2610);

/**
 * The words of a prose row as the card draws them, the Markdown markers out: a list item's bullet
 * or number, a task item's box, a quote's text, and nothing for a blank line or a divider.
 */
function shownText(row: Extract<NoteRow, { kind: "text" }>): string {
  const parsed = row.parsed;
  if (parsed === undefined) return row.text;
  const words = markdownPlainText(parsed);
  if (parsed.kind === "blank" || parsed.kind === "divider") return "";
  if (parsed.kind === "check") {
    return `${parsed.checked === true ? CHECKED_BOX : OPEN_BOX} ${words}`;
  }
  if (parsed.kind === "bullet" || parsed.kind === "ordered") return itemMarker(parsed) + words;
  return words;
}

/**
 * A card's row as a picture paints it.
 */
function paintedRow(row: NoteRow): PaintedNoteRow {
  if (row.kind === "heading") {
    const level = row.parsed?.level;
    return level === 1 || level === 2 || level === 3
      ? { kind: "heading", text: row.text, level }
      : { kind: "heading", text: row.text };
  }
  if (row.kind === "text") {
    const kind = row.parsed?.kind;
    const rule = kind === "quote" || kind === "divider" ? { rule: kind } : {};
    return { kind: "text", text: shownText(row), ...rule };
  }
  return paintedLine(row);
}

/**
 * A card's expression row as a picture paints it: cut into the kit's colored pieces.
 */
function paintedLine(row: Extract<NoteRow, { kind: "line" }>): PaintedNoteRow {
  const pieces = linePieces(row.text, kitSpans(row.text));
  return {
    kind: "line",
    pieces,
    ...(row.result === undefined ? {} : { result: row.result }),
    ...(row.error === undefined ? {} : { error: row.error }),
  };
}

/**
 * What a folded note's header shows at its right: its Total, else its last result.
 */
function foldedAnswer(
  total: string | undefined,
  results: readonly LineResult[],
): PaintedNote["folded"] {
  if (total !== undefined) return { text: total, total: true };
  const summary = foldedSummary(results);
  return summary === undefined ? undefined : { text: summary, total: false };
}

/**
 * Note `block` as its card draws it, with `solved`'s results and Total and `words` for what its
 * text does not say. Only the rows its height has room for are read into pieces.
 */
export function paintedNote(block: SceneBlock, solved: SolvedNote, words: NoteWords): PaintedNote {
  const note = noteRows(block.text, solved.results);
  const total = shownTotal(note, solved.total);
  const title = block.collapsed ? foldedTitle(block.title, block.text) : block.title;
  const placeholder = title.trim() === "";
  const room = Number.isFinite(block.h) && block.h > 0 ? Math.ceil(block.h / SMALLEST_ROW) : 0;
  const rows = block.collapsed ? [] : note.rows.slice(0, room).map(paintedRow);
  const icon = note.solve ? ICONS.solve : ICONS.text;
  const folded = block.collapsed ? foldedAnswer(total, solved.results) : undefined;
  return {
    title: placeholder ? words.untitled : title,
    placeholder,
    rows,
    solve: note.solve,
    ...(total === undefined ? {} : { total }),
    totalLabel: words.total,
    ...(folded === undefined ? {} : { folded }),
    ...(icon === undefined ? {} : { icon }),
    ...(ICONS.alert === undefined ? {} : { alert: ICONS.alert }),
  };
}

/**
 * The words a note's card says, in the language shown now.
 */
export function noteWords(): NoteWords {
  return { untitled: untitledNote(), total: noteTotalLabel() };
}

/**
 * The function a picture's source asks for each block: a note read as its card draws it, from
 * `solved`'s results and Total and `words` (the language shown, read once for each picture), and
 * null for every other kind, which the canvas paints as it draws it.
 */
export function notePictures(
  solved: (id: string) => SolvedNote,
  words: NoteWords = noteWords(),
): (block: SceneBlock) => PaintedNote | null {
  return (block) => block.kind === NOTE.kind ? paintedNote(block, solved(block.id), words) : null;
}
