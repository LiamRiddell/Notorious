/**
 * @module
 * What `board.note.read` answers (#1742, note.md section 13): a note's lines as the card shows
 * them, each with the kind the Markdown reader gives it, a checklist line's state and, while Solve
 * is on, the result worked out for the line and the note's Total, so an agent reads what the person
 * sees. The board's read gives the note's text; the gateway works the text out through the core's
 * Solve pool when the command asks (`RequestCommand.works`), and hands the answer here as `worked`.
 * With Solve off, or a note Solve could not work out, the lines come alone.
 *
 * ```mermaid
 * flowchart LR
 *   READ["The board's read of the note"] --> WORKS["noteToWork: id and text"]
 *   WORKS -->|"the gateway asks Solve"| WORKED["Results and Total, or none"]
 *   READ & WORKED --> ANSWER["noteReadAnswer: lines, results, Total"]
 * ```
 */
import {
  blockDefinition,
  cardMarkdown,
  type MarkdownLineKind,
  parseMarkdownLine,
} from "@notorious/model/blocks";
import { type BlocksMessage, ITEM_ID_PATTERN } from "@notorious/protocol";
import type { RequestAnswer, WorkedNote } from "./registry.ts";
import { object, text } from "./schema.ts";

/**
 * The most lines of one note an answer lists; a longer note is cut here and says so.
 */
export const MAX_NOTE_READ_LINES = 5_000;

/**
 * The input of `board.note.read`: the note to read.
 */
export const NOTE_READ_INPUT = object({
  id: text({ max: 64, pattern: ITEM_ID_PATTERN, description: "The note to read" }),
});

/**
 * What `board.note.read` is asked: the note's id.
 */
export interface NoteReadInput {
  readonly id: string;
}

/**
 * One line of a note read: its place counted from 0, the kind of line it is, its source text and
 * its words with no marks.
 */
export interface NoteReadLine {
  readonly line: number;
  readonly kind: MarkdownLineKind;
  readonly text: string;
  readonly words: string;
  readonly level?: number;
  readonly checked?: boolean;
  readonly result?: string;
  readonly error?: boolean;
}

/**
 * A note as a read holds it: its id, its title and its text.
 */
interface NoteSource {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

/**
 * The note `input` names in a read, or the refusal: `missing` when the read does not hold it and
 * `bad_block` when it is no note (a block whose text is Markdown lines with Solve's results).
 */
function noteOf(input: NoteReadInput, reply: BlocksMessage): NoteSource | RequestAnswer {
  const block = reply.blocks.find((each) => each.id === input.id);
  if (block === undefined) return { ok: false, code: "missing", message: `no block ${input.id}` };
  const definition = blockDefinition(block.kind);
  if (definition?.solve !== true || definition.fields.richText !== undefined) {
    return { ok: false, code: "bad_block", message: "only a note holds lines with results" };
  }
  return { id: block.id, title: block.title, text: block.text };
}

/**
 * Whether `found` is a refusal and not a note.
 */
function isRefusal(found: NoteSource | RequestAnswer): found is RequestAnswer {
  return "ok" in found;
}

/**
 * The notes of a read that `board.note.read` has worked out: the one it names, or none when the
 * read does not hold it as a note (the answer then refuses it).
 */
export function notesToWork(
  input: NoteReadInput,
  reply: BlocksMessage,
): readonly { readonly id: string; readonly text: string }[] {
  const note = noteOf(input, reply);
  return isRefusal(note) ? [] : [{ id: note.id, text: note.text }];
}

/**
 * The result of each line the worker answered, by line number; a line it gave none has none.
 */
function resultsByLine(worked: WorkedNote | undefined) {
  return new Map((worked?.lines ?? []).map((one) => [one.line, one] as const));
}

/**
 * The lines of a note's `text` as read, at most MAX_NOTE_READ_LINES, each with the result `worked`
 * gave it, when it gave one.
 */
export function noteLines(text: string, worked: WorkedNote | undefined): NoteReadLine[] {
  const results = resultsByLine(worked);
  return text.split("\n").slice(0, MAX_NOTE_READ_LINES).map((source, line) => {
    const read = parseMarkdownLine(source);
    const result = results.get(line);
    return {
      line,
      kind: read.kind,
      text: source,
      words: read.runs.map((run) => run.text).join(""),
      ...(read.level === 0 ? {} : { level: read.level }),
      ...(read.checked === null ? {} : { checked: read.checked }),
      ...(result === undefined ? {} : { result: result.text, error: result.error }),
    };
  });
}

/**
 * What `board.note.read` answers for the note `input` names in `reply`: its title, its lines and,
 * when Solve worked the note out, each line's result and the Total.
 */
export function noteReadAnswer(
  input: NoteReadInput,
  reply: BlocksMessage,
  worked: WorkedNote | undefined,
): RequestAnswer {
  const note = noteOf(input, reply);
  if (isRefusal(note)) return note;
  const lines = noteLines(note.text, worked);
  return {
    ok: true,
    value: {
      id: note.id,
      title: note.title,
      solve: worked !== undefined,
      lines,
      truncated: note.text.split("\n").length > MAX_NOTE_READ_LINES,
      // The Markdown the export writes for the note, with its results after their lines (#1840).
      markdown: cardMarkdown(
        { title: note.title, text: note.text },
        (worked?.lines ?? []).map((line) => ({ ...line })),
      ),
      ...(worked?.total === undefined ? {} : { total: worked.total }),
    },
    summary: summary(note.title, lines.length, worked),
  };
}

/**
 * The sentence an agent reads first: the note's title, its lines and its Total when it has one.
 */
function summary(title: string, count: number, worked: WorkedNote | undefined): string {
  const total = worked?.total === undefined ? "" : `, Total ${worked.total}`;
  return `Note, ${title}, ${count} ${count === 1 ? "line" : "lines"}${total}`;
}
