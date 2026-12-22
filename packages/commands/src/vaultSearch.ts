/**
 * @module
 * `vault.search` (#1482, ADR-0149): the vault-wide search index as a registered command, so an
 * agent finds the few blocks it needs across every board instead of reading each one. This module
 * holds what is decided apart from the host: the input and its limits, the answer the core gives
 * (the matching blocks with their boards and scores), and how a hit's title and snippet are cut
 * from the block the board reads back. The core asks the index, the gateway narrows the boards to
 * the agent's scope and reads the blocks, and this module makes the words an agent sees.
 *
 * A snippet is plain text and never more than `SNIPPET_LENGTH` characters: invisible format
 * characters and line breaks are taken out, it is cut around the first matched word on whole
 * words and whole characters, and an ellipsis marks each side that was cut. The text came from a
 * vault, so it is data: nothing in it is read as markup or as an instruction.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["vault_search: query, boards, kinds, limit"] --> SCOPE["Gateway: boards narrowed to the scope"]
 *   SCOPE --> CORE["Core: the index finds the best blocks"]
 *   CORE --> READ["Gateway: reads those blocks from their boards"]
 *   READ --> CUT["Title and snippet cut around the matched words"]
 *   CUT --> ANSWER["Hits, total, reading"]
 * ```
 */
import { VAULT_SEARCH_ANSWER } from "@notorious/protocol";
import { cellText, rowCell } from "@notorious/model/blocks";
import {
  type BlocksMessage,
  BOARD_ID_PATTERN,
  ITEM_ID_PATTERN,
  MAX_SEARCH_QUERY,
  MAX_SEARCH_QUERY_WORDS,
  type TableData,
} from "@notorious/protocol";
import { refine } from "@notorious/validation";
import type { VaultCommand } from "./registry.ts";
import { FILTER_KINDS } from "./selectionPlans.ts";
import { type Infer, list, nullable, number, object, oneOf, optional, text } from "./schema.ts";

/**
 * How many hits one search answers when `limit` is left out.
 */
export const DEFAULT_VAULT_SEARCH_LIMIT = 20;

/**
 * The most hits one search answers.
 */
export const MAX_VAULT_SEARCH_LIMIT = 100;

/**
 * The most boards one search may name.
 */
export const MAX_VAULT_SEARCH_BOARDS = 100;

/**
 * The most characters a hit's snippet holds, the ellipses that mark a cut included.
 */
export const SNIPPET_LENGTH = 160;

/**
 * The most characters a hit's title holds, an ellipsis included.
 */
export const HIT_TITLE_LENGTH = 120;

/**
 * How much of a block's text is read for the first matched word. A block of a million characters
 * costs no more than this to cut; a match past it is still a hit, and its snippet shows the start
 * of the block.
 */
export const SNIPPET_SCAN = 50_000;

/**
 * How many characters of context the snippet keeps before the first matched word.
 */
const LEAD = 40;

/**
 * The mark that shows the snippet or title was cut.
 */
const ELLIPSIS = "…";

/**
 * Invisible format characters: zero-width spaces and joiners, direction marks and overrides, the
 * byte order mark and soft hyphens. The index drops them before it splits words, so a query and a
 * snippet drop them too.
 */
const FORMAT_CHARACTERS = /\p{Cf}/gu;

/**
 * Every kind of line break, tab, control character and run of white space: one space in a
 * snippet, so a snippet is always one line.
 */
const SPACING = /[\s\p{Cc}\p{Zl}\p{Zp}]+/gu;

/**
 * A combining mark.
 */
const MARK = /\p{M}/u;

/**
 * The scripts whose accents the index folds off.
 */
const FOLDED_SCRIPT = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;

/**
 * The longest word the index keeps, in code units.
 */
const MAX_WORD = 64;

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "word" });

/**
 * How many words a query holds, counted as the index splits them: invisible format characters
 * dropped, then every word-like piece of text. A query of punctuation, spaces and zero-width
 * characters holds none.
 */
export function queryWordCount(query: string): number {
  let count = 0;
  for (const segment of SEGMENTER.segment(query.replace(FORMAT_CHARACTERS, ""))) {
    if (segment.isWordLike === true) count++;
  }
  return count;
}

/**
 * A query `vault.search` can run: 1 to MAX_SEARCH_QUERY characters holding 1 to
 * MAX_SEARCH_QUERY_WORDS words. The refusals say which limit was missed.
 */
const QUERY = refine(
  refine(
    text({
      min: 1,
      max: MAX_SEARCH_QUERY,
      description: "The words to find, read as plain text: 1 to 256 characters and at most 16 " +
        "words. Case and accents do not matter, the last word may be a start (`budg` finds " +
        "`budget`), and a near spelling is found. `*`, `.`, quotes and markup mean themselves",
    }),
    (query) => queryWordCount(query) >= 1,
    "must hold at least one word",
  ),
  (query) => queryWordCount(query) <= MAX_SEARCH_QUERY_WORDS,
  `must hold at most ${MAX_SEARCH_QUERY_WORDS} words`,
);

/**
 * What `vault.search` takes: the words, and optionally the boards, the kinds and how many hits.
 */
export const VAULT_SEARCH_INPUT = object({
  query: QUERY,
  boards: optional(
    list(
      text({
        max: 26,
        pattern: BOARD_ID_PATTERN,
        description: "A board's id, as board_list gives it",
      }),
      {
        max: MAX_VAULT_SEARCH_BOARDS,
        unique: true,
        description: "Search only these boards; every board you may read unless given",
      },
    ),
  ),
  kinds: optional(
    list(oneOf(FILTER_KINDS, "A kind of block, or connector"), {
      max: FILTER_KINDS.length,
      unique: true,
      description: "Search only these kinds of block, or connector; every kind unless given",
    }),
  ),
  limit: optional(
    number({
      min: 1,
      max: MAX_VAULT_SEARCH_LIMIT,
      whole: true,
      description: `How many hits to answer, best first: ${DEFAULT_VAULT_SEARCH_LIMIT} unless ` +
        `given, at most ${MAX_VAULT_SEARCH_LIMIT}`,
    }),
  ),
});

/**
 * The input of `vault.search`.
 */
export type VaultSearchInput = Infer<typeof VAULT_SEARCH_INPUT>;

/**
 * The tool's description: what it finds, what the answer holds, and the filters that are not in
 * the index yet, so an agent does not pass one and trust it was applied.
 */
const DESCRIPTION = "Searches the words of every board you may read at once, as the app's search " +
  "does, and answers the best blocks first: for each hit its `board` and `boardName`, the " +
  "`block` (a connector's id for a connector), its `kind`, a `title` (a frame's name, a link's " +
  "title, a connector's label), a short plain-text `snippet` of at most 160 characters cut " +
  "around the first matched word, and a `score` (higher is better). Also answers `total`, how " +
  "many blocks matched in all (`limit` of them are listed, 20 unless given, at most 100), and " +
  "`reading`, how many boards the index has not read yet: above zero, the answer may be " +
  "partial and a later search may find more. `unreadBoards`, when present, counts boards that " +
  "could not be read for titles and snippets now: their hits are listed with an empty title " +
  "and snippet. Read a hit's block with board_block_read. A word inside a content document, " +
  "such as a row of a dataset, is answered once under `pointed`, however many blocks show it: " +
  "each with its `asset`, the `entry` it was found in (a dataset's row id), a `score`, and the " +
  "`blocks` in the boards you may read that show it, each with its `board`, `boardName`, " +
  "`block`, `kind` and `title`; `pointedTotal` counts them. A block whose content belongs to a " +
  "plugin outside your command groups (a dataset without `tables`) is never listed, nor counted. " +
  "Read the row through the block's " +
  "content. It " +
  "looks in the text of notes, stickies, text blocks and shapes, frame names, connector " +
  "labels, links' titles and addresses, tags, images' alt text and the cells and file names of " +
  "tables. `boards` narrows it to boards you may read (a board you may not read is refused, " +
  "never answered), `kinds` to kinds of block or `connector`. Filters by project, author or " +
  "date and a boost for recent edits are not in the index yet: this tool takes none and ranks " +
  "by relevance only. Nothing changes.";

/**
 * The command: a vault command that only reads. Every agent that may read is offered it, since
 * the gateway narrows the boards to the ones its scope reaches; `searches` tells the gateway to
 * do so and to add the snippets.
 */
export const VAULT_SEARCH: VaultCommand<VaultSearchInput> = {
  kind: "vault",
  name: "vault.search",
  title: "Search the vault",
  description: DESCRIPTION,
  effect: "read",
  input: VAULT_SEARCH_INPUT,
  anyScope: true,
  searches: true,
  output: VAULT_SEARCH_ANSWER,
};

/**
 * One block the index found, as the core answers it: where it is and how well it matched.
 */
export const VAULT_SEARCH_FOUND_HIT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  boardName: text({ max: 200 }),
  id: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  kind: text({ min: 1, max: 32, pattern: /^[a-z][A-Za-z_]*$/ }),
  score: number({ min: 0, max: Number.MAX_VALUE }),
});

/**
 * The most blocks one pointed match lists: as many as the search worker names.
 */
export const MAX_POINTED_BLOCKS_LISTED = 100;

/**
 * One block that points at a content document a match was found in, with its board's name and
 * the plugin that owns the content a block of its kind shows (#1677), or null when no plugin here
 * does. The gateway answers a match only through blocks whose owner the agent's groups reach; an
 * answer without `owner` reaches no session with groups.
 */
export const VAULT_SEARCH_POINTING_BLOCK = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  boardName: text({ max: 200 }),
  id: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  kind: text({ min: 1, max: 32, pattern: /^[a-z][A-Za-z_]*$/ }),
  owner: optional(nullable(text({ min: 1, max: 72, pattern: /^[a-z][A-Za-z0-9./+-]{0,71}$/ }))),
});

/**
 * One match in a content document (#1675, ADR-0414 §8): the asset and the entry (a dataset's row)
 * it was found in, how well it matched, and every block in the boards searched that shows it.
 */
export const VAULT_SEARCH_POINTED = object({
  // An asset id is a vault id, as a board id is; the model's main entry stays off the page.
  asset: text({ min: 26, max: 26, pattern: BOARD_ID_PATTERN }),
  entry: text({ max: 64, pattern: ITEM_ID_PATTERN }),
  score: number({ min: 0, max: Number.MAX_VALUE }),
  blocks: list(VAULT_SEARCH_POINTING_BLOCK, { min: 1, max: MAX_POINTED_BLOCKS_LISTED }),
});

/**
 * What the core answers for `vault.search`: the blocks the index found, how many matched in all,
 * how many boards it had not read yet, and the index's own words the query matched, which the
 * snippets are cut around; and the matches in content documents, each once with the blocks that
 * show it (absent from an older core's answer).
 */
export const VAULT_SEARCH_FOUND = object({
  total: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  reading: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  words: list(text({ max: MAX_WORD }), { max: 1_024 }),
  hits: list(VAULT_SEARCH_FOUND_HIT, { max: MAX_VAULT_SEARCH_LIMIT }),
  pointedTotal: optional(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true })),
  pointed: optional(list(VAULT_SEARCH_POINTED, { max: MAX_VAULT_SEARCH_LIMIT })),
});

/**
 * One match in a content document, as the core answers it.
 */
export type VaultSearchPointed = Infer<typeof VAULT_SEARCH_POINTED>;

/**
 * What the core answers for `vault.search`.
 */
export type VaultSearchFound = Infer<typeof VAULT_SEARCH_FOUND>;

/**
 * One block the index found.
 */
export type VaultSearchFoundHit = VaultSearchFound["hits"][number];

/**
 * One hit as an agent reads it.
 */
export interface VaultSearchHit {
  readonly board: string;
  readonly boardName: string;
  readonly block: string;
  readonly kind: string;
  readonly title: string;
  readonly snippet: string;
  readonly score: number;
}

/**
 * `word` as the index keeps it: Unicode NFKC, lower case, and accents folded off Latin, Greek
 * and Cyrillic letters, cut to the longest word it keeps. A copy of the index's own rule, so a
 * word of the text is compared with the words the index matched.
 */
export function foldedWord(word: string): string {
  const lower = word.normalize("NFKC").toLowerCase().normalize("NFD");
  let folded = "";
  let base = "";
  for (const character of lower) {
    // A mark after a letter of a folded script is an accent and goes; any other mark stays.
    const isMark = MARK.test(character);
    if (isMark && FOLDED_SCRIPT.test(base)) continue;
    if (!isMark) base = character;
    folded += character;
  }
  return folded.normalize("NFC").slice(0, MAX_WORD);
}

/**
 * `text` as one clean line: broken characters replaced, invisible format characters dropped,
 * every run of white space and control characters one space, trimmed.
 */
export function oneLineOf(text: string): string {
  return text.toWellFormed().replace(FORMAT_CHARACTERS, "").replace(SPACING, " ").trim();
}

/**
 * `index` moved back one when it falls between the two halves of a character, so a slice that
 * ends there ends on a whole character.
 */
function wholeEnd(text: string, index: number): number {
  const unit = text.charCodeAt(index);
  return index > 0 && unit >= 0xdc00 && unit <= 0xdfff ? index - 1 : index;
}

/**
 * `index` moved forward one when it falls between the two halves of a character, so a slice that
 * starts there starts on a whole character.
 */
function wholeStart(text: string, index: number): number {
  const unit = text.charCodeAt(index);
  return unit >= 0xdc00 && unit <= 0xdfff ? index + 1 : index;
}

/**
 * The first `limit` characters of `text`, never ending between the two halves of a character.
 */
function head(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, wholeEnd(text, limit));
}

/**
 * The start of the first word of `line` that is one of `words`, or -1 when none of the first
 * SNIPPET_SCAN characters is. `words` are the index's folded words.
 */
export function firstMatch(line: string, words: ReadonlySet<string>): number {
  if (words.size === 0) return -1;
  for (const segment of SEGMENTER.segment(line.slice(0, SNIPPET_SCAN))) {
    if (segment.isWordLike === true && words.has(foldedWord(segment.segment))) return segment.index;
  }
  return -1;
}

/**
 * `line` cut to at most `length` characters around the character at `anchor`, on whole words
 * where it can and never inside a character, with an ellipsis on each side that was cut.
 */
function windowOf(line: string, anchor: number, length: number): string {
  if (line.length <= length) return line;
  // Both ellipses are reserved, so the result never passes `length`.
  const room = length - 2;
  // Start a little before the match, at the beginning of a word.
  let start = Math.max(0, anchor - LEAD);
  if (start > 0) {
    const space = line.indexOf(" ", start);
    start = space !== -1 && space < anchor ? space + 1 : wholeStart(line, start);
  }
  let end = Math.min(line.length, start + room);
  if (end < line.length) {
    // End on a word where one fits after the match.
    const space = line.lastIndexOf(" ", end);
    end = space > anchor ? space : wholeEnd(line, end);
  }
  const before = start > 0 ? ELLIPSIS : "";
  const after = end < line.length ? ELLIPSIS : "";
  return `${before}${line.slice(start, end).trimEnd()}${after}`;
}

/**
 * The snippet for `candidates`, the places a block's words can be read from, best first: the
 * first that holds a matched word, cut around it; or the start of the first that holds anything
 * when none does (a near spelling or a tag matched). Empty when there is nothing to read.
 */
export function snippetOf(candidates: readonly string[], words: ReadonlySet<string>): string {
  // Only the part that is scanned is cleaned, so a block of a million characters costs no more.
  const lines = candidates.map((candidate) => oneLineOf(head(candidate, SNIPPET_SCAN)))
    .filter((line) => line !== "");
  for (const line of lines) {
    const at = firstMatch(line, words);
    if (at !== -1) return windowOf(line, at, SNIPPET_LENGTH);
  }
  const first = lines[0];
  return first === undefined ? "" : windowOf(first, 0, SNIPPET_LENGTH);
}

/**
 * A title cut to HIT_TITLE_LENGTH characters on one line.
 */
export function titleOf(title: string): string {
  return windowOf(oneLineOf(title), 0, HIT_TITLE_LENGTH);
}

/**
 * The lines a table reads as, a row each with its cells apart by tabs and its files' names after
 * them, as the index reads them. Reading stops once SNIPPET_SCAN characters are gathered.
 */
function tableLines(table: TableData): string {
  const lines: string[] = [table.columns.map((column) => column.name).join("\t")];
  let used = 0;
  for (const row of table.rows) {
    if (used >= SNIPPET_SCAN) break;
    const cells = table.columns.map((column) => cellText(column, rowCell(row, column.id)));
    for (const file of row.files ?? []) cells.push(file.name);
    const line = cells.join("\t");
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join("\n");
}

/**
 * A hit as an agent reads it, or null when the board no longer holds what the index found (the
 * block was removed after it was read). `reply` is what the board answered for the block; a
 * connector's id finds it among the connectors.
 */
export function describeHit(
  found: VaultSearchFoundHit,
  reply: BlocksMessage,
  words: ReadonlySet<string>,
): VaultSearchHit | null {
  const place = { board: found.board, boardName: found.boardName, block: found.id };
  // A block is read from its text, its link's address and a table's rows, then its title.
  const block = reply.blocks.find((candidate) => candidate.id === found.id);
  if (block !== undefined) {
    const rows = block.table === undefined ? "" : tableLines(block.table);
    const body = [block.text, block.href ?? "", rows];
    return {
      ...place,
      kind: found.kind,
      title: titleOf(block.title),
      snippet: snippetOf([...body, block.title], words),
      score: found.score,
    };
  }
  // Otherwise the hit is a connector, read from its labels; one the board lost is dropped.
  const connector = reply.connectors.find((candidate) => candidate.id === found.id);
  if (connector === undefined) return null;
  const labels = [connector.label, ...(connector.labels ?? []).map((label) => label.text)];
  return {
    ...place,
    kind: found.kind,
    title: titleOf(connector.label),
    snippet: snippetOf([labels.join(" ")], words),
    score: found.score,
  };
}

/**
 * The hit of a block the board could not be read for: its place and score, with no title and no
 * snippet, so the agent still learns where to look.
 */
export function unreadHit(found: VaultSearchFoundHit): VaultSearchHit {
  return {
    board: found.board,
    boardName: found.boardName,
    block: found.id,
    kind: found.kind,
    title: "",
    snippet: "",
    score: found.score,
  };
}

/**
 * The words the core answered as a set of folded words, for finding them in text.
 */
export function matchedWords(words: readonly string[]): ReadonlySet<string> {
  return new Set(words.map(foldedWord));
}
