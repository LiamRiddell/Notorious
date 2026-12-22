/**
 * @module
 * Find and replace across the whole board (#1252): `board.text.replace` changes the words typed
 * to the replacement in every note, sticky, shape, frame title, connector label and table of the
 * board, or in the ones named, as one change and so one undo step.
 *
 * - The words are matched literally, with the options match case and whole word (see
 *   `replaceMatches.ts`), never as the search index matches them, so only text that reads exactly
 *   as typed changes.
 * - `types` narrows it to families of content, the same families Find offers; left out, all six
 *   families that hold words a replace may change.
 * - `ids` narrows it to the blocks and connectors named, and `first` to the first occurrence in
 *   reading order (or, with `ids`, in the order named), which is how the find bar's Replace
 *   changes one match.
 * - What a lock protects is never changed: a block locked in place or on a locked layer, a
 *   connector locked in place, and a block another writer holds. Each is named in the report,
 *   with who holds it, and so is a block the replacement would make too long for its kind. The
 *   rest still changes; a replace is not refused for the blocks it had to leave.
 *
 * ```mermaid
 * flowchart TB
 *   INPUT["find, replace, options, types, ids, first"] --> SCAN["Scan the items of the chosen families"]
 *   SCAN --> HITS["Items that hold the words, in reading order"]
 *   HITS --> EACH{"Each item"}
 *   EACH -->|"locked, held, too long"| SKIP["Named in the report"]
 *   EACH -->|"free"| EDITS["Its edits join the change"]
 *   EDITS --> ONE["One change, one undo step"]
 *   SKIP --> REPORT["done: replaced, skipped"]
 *   EDITS --> REPORT
 * ```
 */
import type { Board, Connector } from "@notorious/model";
import { blockDefinition } from "@notorious/model/blocks";
import {
  type BoardOperation,
  isHiddenCharacter,
  type LockOwner,
  MAX_RUN_OPERATIONS,
  MAX_SKIPPED_LISTED,
  type SkippedItem,
  type SkipReason,
} from "@notorious/protocol";
import { FIND_FILTERS, type FindFilter, findKinds, matchOrder } from "./findPlans.ts";
import { type MatchOptions, MAX_REPLACEMENT, wordsToFind } from "./replaceMatches.ts";
import {
  blockChange,
  type Change,
  connectorChange,
  type ReplaceWords,
  tableChange,
  TOO_LONG,
} from "./replaceTargets.ts";
import { CommandError, type PlanPlace, type PlanReport } from "./registry.ts";

/**
 * The families of content a replace may change. Links' titles and addresses and images' alt text
 * are left to their own commands, since a replace changes what a person typed into a card.
 */
export const REPLACE_FILTERS: readonly FindFilter[] = Object.freeze(
  FIND_FILTERS.filter((filter) => !["all", "links", "images"].includes(filter)),
);

/**
 * What `board.text.replace` is asked for.
 */
export interface ReplaceInput {
  readonly find: string;
  readonly replace: string;
  readonly matchCase?: boolean | undefined;
  readonly wholeWord?: boolean | undefined;
  readonly types?: readonly FindFilter[] | undefined;
  readonly ids?: readonly string[] | undefined;
  readonly first?: boolean | undefined;
}

/**
 * The characters a replacement may hold although they are hidden ones: a tab, a line feed, and
 * the two joiners that join the parts of an emoji or a word in some scripts.
 */
const ALLOWED_HIDDEN = new Set([0x09, 0x0a, 0x200c, 0x200d]);

/**
 * Every line break that is not a plain line feed: a carriage return with or without a line feed,
 * a next line, a line separator and a paragraph separator.
 */
const OTHER_LINE_BREAKS = new RegExp("\r\n?|[\u0085\u2028\u2029]", "g");

/**
 * The replacement as it is inserted: every line break of any kind a plain line feed, and refused
 * `invalid` when it holds a hidden character such as a direction override or a zero-width space,
 * which would let one call plant text no one can see in every note of a board. The words to find
 * may hold them, so a board can be cleaned of them.
 */
export function replacementText(value: string): string {
  const text = value.replace(OTHER_LINE_BREAKS, "\n");
  if (text.length > MAX_REPLACEMENT) {
    throw new CommandError("invalid", `replace: at most ${MAX_REPLACEMENT} characters`);
  }
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (isHiddenCharacter(code) && !ALLOWED_HIDDEN.has(code)) {
      const hex = code.toString(16).toUpperCase().padStart(4, "0");
      throw new CommandError("invalid", `replace: holds a hidden character (U+${hex})`);
    }
  }
  return text;
}

/**
 * An item that holds the words: where it sits (for the reading order), what it is, and what the
 * replace does to it.
 */
interface Hit {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly change: Change | typeof TOO_LONG;
}

/**
 * Where a connector sits: the top left of the box around its ends, as Find places it.
 */
function connectorPlace(board: Board, connector: Connector): { x: number; y: number } {
  const ends = [connector.from, connector.to].map((end) =>
    typeof end === "string" ? board.block(end) : end
  );
  const xs = ends.flatMap((end) => (end === undefined ? [] : [end.x]));
  const ys = ends.flatMap((end) => (end === undefined ? [] : [end.y]));
  return {
    x: xs.length === 0 ? Number.NaN : Math.min(...xs),
    y: ys.length === 0 ? Number.NaN : Math.min(...ys),
  };
}

/**
 * The ids of the blocks to look at: those named that the board holds, or every block.
 */
function blocksToRead(board: Board, ids: readonly string[] | undefined): Iterable<string> {
  return ids === undefined ? board.blockIds() : ids.filter((id) => board.hasBlock(id));
}

/**
 * The connectors to look at: those named that the board holds, or every connector.
 */
function connectorsToRead(board: Board, ids: readonly string[] | undefined): Iterable<Connector> {
  if (ids === undefined) return board.connectors().values();
  return ids.flatMap((id) => {
    const connector = board.connector(id);
    return connector === undefined ? [] : [connector];
  });
}

/**
 * What a replace does to block `id` of `kind`: a table is read whole, every other kind from its
 * title and text alone, which is how a walk over every block of a large board stays cheap.
 */
function changeOf(
  board: Board,
  id: string,
  kind: string,
  words: ReplaceWords,
): Change | typeof TOO_LONG | null {
  if (blockDefinition(kind)?.fields.table === true) {
    const table = board.block(id);
    return table === undefined ? null : tableChange(table, words);
  }
  const read = board.wordsOf(id);
  return read === undefined ? null : blockChange({ id, ...read }, words);
}

/**
 * Every block and connector of the chosen kinds that holds the words, with what a replace would
 * do to it. `words` gives each item its own reading of the words and its own budget of how many
 * occurrences it may change: all of them, or for the first match, one.
 */
function hitsOn(board: Board, input: ReplaceInput, words: () => ReplaceWords): Hit[] {
  const kinds = new Set(findKinds(input.types ?? REPLACE_FILTERS));
  const hits: Hit[] = [];
  for (const id of blocksToRead(board, input.ids)) {
    const kind = board.kindOf(id);
    if (kind === undefined || !kinds.has(kind)) continue;
    const change = changeOf(board, id, kind, words());
    const place = board.placeOf(id);
    if (change !== null) {
      hits.push({ id, kind, x: place?.x ?? Number.NaN, y: place?.y ?? Number.NaN, change });
    }
  }
  if (!kinds.has("connector")) return hits;
  for (const connector of connectorsToRead(board, input.ids)) {
    const change = connectorChange(connector, words());
    if (change === null) continue;
    hits.push({ id: connector.id, kind: "connector", ...connectorPlace(board, connector), change });
  }
  return hits;
}

/**
 * Why an item is left alone, and who holds it when that is known.
 */
interface Skip {
  readonly reason: SkipReason;
  readonly by?: LockOwner;
}

/**
 * Why a replace leaves `hit` alone; null when it may change. A lock in place (the item's own or
 * its layer's) comes before another writer's hold, and both before a text too long, so an item
 * says the most that stops it.
 */
function skipOf(
  board: Board,
  hit: Hit,
  at: PlanPlace,
  lockedLayers: ReadonlySet<string>,
): Skip | null {
  const line = hit.kind === "connector";
  const lock = line ? board.connectorLockOf(hit.id) : board.lockOf(hit.id);
  if (lock?.locked === true) {
    return lock.by === null ? { reason: "locked" } : { reason: "locked", by: lock.by };
  }
  if (!line && lockedLayers.has(board.layerOf(hit.id)?.id ?? "")) return { reason: "locked" };
  const holder = line ? undefined : at.held?.(hit.id);
  if (holder !== undefined) return { reason: "held", by: holder };
  return hit.change === TOO_LONG ? { reason: "too_long" } : null;
}

/**
 * The ids of the board's locked layers.
 */
function lockedLayerIds(board: Board): ReadonlySet<string> {
  return new Set(board.layers().filter((layer) => layer.locked).map((layer) => layer.id));
}

/**
 * The counts of a replace in the plan's report, started at nothing when the replace begins.
 */
function replacedIn(report: PlanReport): NonNullable<PlanReport["replaced"]> {
  report.replaced ??= { occurrences: 0, items: 0, skipped: 0 };
  return report.replaced;
}

/**
 * Notes an item left alone in the plan's report, counting it and naming it while there is room.
 */
function noteSkipped(at: PlanPlace, hit: Hit, why: Skip): void {
  const report = at.report;
  if (report === undefined) return;
  const replaced = replacedIn(report);
  replaced.skipped++;
  if (report.skipped.length >= MAX_SKIPPED_LISTED) return;
  const item: SkippedItem = {
    id: hit.id,
    kind: hit.kind,
    reason: why.reason,
    ...(why.by === undefined ? {} : { by: why.by }),
  };
  report.skipped.push(item);
}

/**
 * The edits that replace `input.find` with `input.replace` on `board`. Refused `invalid` for a
 * replacement that holds a hidden character, and `too_large` for more edits than one change
 * holds, which says to narrow the replace by `types` or `ids`.
 */
export function planReplace(input: ReplaceInput, board: Board, at: PlanPlace): BoardOperation[] {
  const options: MatchOptions = {
    matchCase: input.matchCase === true,
    wholeWord: input.wholeWord === true,
  };
  const words = wordsToFind(input.find, options.matchCase);
  if (words === "") throw new CommandError("invalid", "find: the words to find are empty");
  const replacement = replacementText(input.replace);
  if (at.report !== undefined) replacedIn(at.report);
  const first = input.first === true;
  const hits = hitsOn(board, input, () => ({
    words,
    replacement,
    options,
    budget: { left: first ? 1 : Number.MAX_SAFE_INTEGER },
  }));
  // Reading order, or for one match from a list of ids, the order the ids were named in.
  const ordered = input.ids !== undefined && first ? hits : matchOrder(hits);
  const lockedLayers = lockedLayerIds(board);
  const operations: BoardOperation[] = [];
  for (const hit of ordered) {
    const why = skipOf(board, hit, at, lockedLayers);
    if (why !== null) {
      noteSkipped(at, hit, why);
      continue;
    }
    if (hit.change === TOO_LONG) continue;
    operations.push(...hit.change.operations);
    if (at.report !== undefined) {
      const replaced = replacedIn(at.report);
      replaced.occurrences += hit.change.occurrences;
      replaced.items++;
    }
    if (first) break;
  }
  if (operations.length > MAX_RUN_OPERATIONS) {
    throw new CommandError(
      "too_large",
      `a replace makes at most ${MAX_RUN_OPERATIONS} edits; narrow it with types or ids`,
    );
  }
  return operations;
}
