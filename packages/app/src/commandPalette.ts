/**
 * @module
 * The command palette's rows and search (#493): which commands the palette lists, what their keys
 * read as on this keyboard, and how typed words narrow them. The palette runs commands that take
 * no input and can run now (Fit to screen, Show or hide the grid, Undo, Find on the board), the
 * ones a person would otherwise reach by a menu or a key. A command that needs a value (Move a
 * block, Nudge) is left to the keys, the menus and agents. Words are plain text: no pattern is
 * read, and a word that names an inherited property is only a word.
 *
 * ```mermaid
 * flowchart LR
 *   REG["Command registry"] --> KEEP{"A view, selection or<br/>history command that<br/>runs with no input now?"}
 *   KEEP -->|"yes"| ROW["Row: title, help, keys"]
 *   ROW --> NARROW["Typed words narrow the rows"]
 *   NARROW --> LIST["The list: best first, at most 50"]
 * ```
 */
import {
  chordLabel,
  type CommandRegistry,
  type KeyPlatform,
  parseChord,
} from "@notorious/commands";

/**
 * How many rows the palette lists at once.
 */
export const MAX_PALETTE_ROWS = 50;

/**
 * The longest query kept, in characters.
 */
export const MAX_PALETTE_QUERY = 80;

/**
 * One command the palette can run.
 */
export interface PaletteRow {
  /**
   * The command's name, which the palette runs.
   */
  readonly name: string;
  readonly title: string;
  /**
   * What the command does, in a sentence.
   */
  readonly help: string;
  /**
   * Its keys as this keyboard writes them, such as "Ctrl F".
   */
  readonly keys: readonly string[];
  /**
   * The row's words whole, for the palette's detail line under the list when the row is the
   * chosen one: a row's hint is one clipped line, and a row whose full words a person needs to
   * read before choosing it (a recipe's author and scope) gives them here. Absent for a command.
   */
  readonly detail?: string;
}

/**
 * Where the palette's commands come from and how one runs.
 */
export interface PaletteSource {
  /**
   * The rows that can run now.
   */
  rows(): readonly PaletteRow[];
  /**
   * More rows, which arrive once the palette has opened and are listed after the first (a vault's
   * recipes, read from the core). A read that fails answers the rows it has, never throws.
   */
  later?(): Promise<readonly PaletteRow[]>;
  /**
   * Runs the command a row names.
   */
  run(name: string): void;
}

/**
 * How many keys a row shows: the first two, so a command with many keys stays on one line.
 */
export const MAX_ROW_KEYS = 2;

/**
 * The developer references a description names where a command came from, in brackets: issue
 * numbers and ADRs, alone or together ("(#993, ADR-0240)"), which a person never reads.
 */
const REFERENCES = /\s*\((?:\s*(?:#\d+|ADR-\d+)\s*[,;]?)+\)/g;

/**
 * A command's id as a description names it for an agent: dotted (`board.block.duplicate`) or as
 * its MCP tool (`board_block_read`), in backticks or bare.
 */
const COMMAND_ID = String.raw`\x60?\b[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){2,}\b\x60?|` +
  String.raw`\x60?\b[a-z][a-z0-9]*(?:_[a-z0-9]+){2,}\b\x60?`;

/**
 * A command named as the way something is done ("with board.block.duplicate"), which a person
 * reads as nothing, so it goes with its word.
 */
const DONE_WITH = new RegExp(
  String.raw`\s+(?:with|by|through|via|using|from)\s+(?:the\s+)?(?:${COMMAND_ID})`,
  "g",
);

/**
 * Markup or an id left in a part of a sentence: a backtick, or a command id.
 */
const MARKED = new RegExp(String.raw`\x60|${COMMAND_ID}`);

/**
 * The parts of a sentence a person can read: its clauses up to the first one that still holds
 * markup (an input's name in backticks, an id), which a description writes for an agent. Null
 * when the first clause holds markup, so no help is better than help that reads wrong.
 */
function readableClauses(
  sentence: string,
): { readonly text: string; readonly whole: boolean } | null {
  // A command taken out between two commas leaves one comma, and none before a stop.
  const unnamed = sentence.replace(DONE_WITH, "").replace(/,\s*(?=[,.;:!?])/g, "");
  const clauses = unnamed.split(/(?=[,;:(])/);
  const kept: string[] = [];
  for (const clause of clauses) {
    if (MARKED.test(clause)) break;
    kept.push(clause);
  }
  if (kept.length === 0) return null;
  return { text: kept.join("").trim(), whole: kept.length === clauses.length };
}

/**
 * The first sentence of a command's description as a person reads it (parity pass 18): without
 * its developer references, a command named as the way it is done, or any clause that names an
 * input in backticks or an id, cut at 160 characters. A first clause that holds markup gives no
 * help at all.
 */
export function helpOf(description: unknown): string {
  if (typeof description !== "string") return "";
  const plain = description.replace(REFERENCES, "").replace(/\s+/g, " ").trim();
  const end = plain.search(/[.!?](\s|$)/);
  const sentence = end < 0 ? plain : plain.slice(0, end + 1);
  const readable = readableClauses(sentence);
  if (readable === null) return "";
  // A sentence cut short of its markup ends with a full stop of its own.
  const text = readable.whole
    ? readable.text
    : `${readable.text.replace(/(?:[\s,;:]+|\s+(?:or|and|but|with|to))+$/, "")}.`;
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

/**
 * The commands the palette does not list: itself.
 */
const LEFT_OUT: ReadonlySet<string> = new Set(["app.command_bar.open"]);

/**
 * Whether a command is one the palette may list: a view command, a selection command, or the
 * history steps. Edit commands change board data from values only a caller can give.
 */
function listable(kind: string, name: string): boolean {
  return kind === "view" || kind === "selection" || name === "board.history.undo" ||
    name === "board.history.redo";
}

/**
 * Every row the registry offers that `available` allows with no input, by title.
 */
export function paletteRows(
  registry: CommandRegistry,
  available: (name: string) => boolean,
  platform: KeyPlatform,
): PaletteRow[] {
  const rows: PaletteRow[] = [];
  for (const command of registry.list()) {
    if (LEFT_OUT.has(command.name) || !listable(command.kind, command.name)) continue;
    if (!available(command.name)) continue;
    const keys = (command.keys ?? []).slice(0, MAX_ROW_KEYS).map((binding) =>
      chordLabel(parseChord(binding.keys), platform)
    );
    rows.push({
      name: command.name,
      title: command.title,
      help: helpOf(command.description),
      keys,
    });
  }
  return rows.sort((left, right) => left.title.localeCompare(right.title, "en"));
}

/**
 * The words of a text for matching: normalized (NFKC), lower case, accents folded, split on
 * anything that is not a letter or a digit.
 */
export function paletteWords(text: unknown): string[] {
  if (typeof text !== "string") return [];
  const cut = [...text.slice(0, MAX_PALETTE_QUERY * 2)].slice(0, MAX_PALETTE_QUERY).join("");
  return cut.toWellFormed().normalize("NFKC").toLowerCase().normalize("NFD")
    .replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
}

/**
 * How well a row answers the words: 0 when some word is in neither its title nor its name, else
 * higher the earlier the words start its title words (a word starting the title is best).
 */
function score(row: PaletteRow, asked: readonly string[]): number {
  const title = paletteWords(row.title);
  const name = paletteWords(row.name);
  let total = 1;
  for (const word of asked) {
    const at = title.findIndex((each) => each.startsWith(word));
    if (at >= 0) {
      total += at === 0 ? 4 : 3;
    } else if (
      title.some((each) => each.includes(word)) || name.some((each) => each.includes(word))
    ) {
      total += 1;
    } else {
      return 0;
    }
  }
  return total;
}

/**
 * The rows that answer `query`, best first and at most `MAX_PALETTE_ROWS`; every row, in title
 * order, when the query has no words.
 */
export function narrowRows(rows: readonly PaletteRow[], query: unknown): PaletteRow[] {
  const asked = paletteWords(query);
  // A query of only spaces lists everything; one of only punctuation has no words to match and
  // lists nothing, rather than a list that has nothing to do with what was typed.
  if (asked.length === 0) {
    return typeof query === "string" && query.trim() !== "" ? [] : rows.slice(0, MAX_PALETTE_ROWS);
  }
  return rows.map((row, at) => ({ row, at, points: score(row, asked) }))
    .filter((each) => each.points > 0)
    .sort((left, right) => right.points - left.points || left.at - right.at)
    .slice(0, MAX_PALETTE_ROWS).map((each) => each.row);
}

/**
 * The place of the chosen row in `rows`: the row named `name`, wherever the list put it now, or
 * the first when none is named or the named row is gone. The palette keeps its choice by name, so
 * rows that arrive after a Down press, or words that narrow the list, never move the highlight to
 * another command under the person's finger.
 */
export function chosenAt(rows: readonly PaletteRow[], name: string | null): number {
  if (name === null) return 0;
  const at = rows.findIndex((row) => row.name === name);
  return at < 0 ? 0 : at;
}

/**
 * The row after (`by` 1) or before (`by` -1) the one at `at`, wrapping at the ends; 0 when the
 * list is empty or `at` is not a place in it.
 */
export function stepRow(at: number, by: 1 | -1, count: number): number {
  if (!Number.isInteger(count) || count <= 0) return 0;
  if (!Number.isInteger(at) || at < 0 || at >= count) return by === 1 ? 0 : count - 1;
  return (at + by + count) % count;
}
