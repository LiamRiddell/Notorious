/**
 * @module
 * How a board keeps which cards are folded (#1519, ADR-0344). The state of a fold used to be a
 * `collapsed` flag on each card, so folding 10,000 cards wrote 10,000 flags into the CRDT, one
 * call each. Now a command writes one record per direction into the document's `folds` root map:
 * `{ collapsed, ids, stamp }`, the ids of every card it folded (or unfolded) joined in one string.
 * A card is folded when the newest record that names it says so, and otherwise by its own flag,
 * which is what the card was made with and what every board written before schema 44 holds.
 *
 * A record is written once and never changed, as the vault's files are. Its key orders it:
 * `<counter>-<peer>-<part>`, the counter one past the highest any record in the document holds when
 * it is written (a Lamport clock over the records alone), the peer the writer's id, both padded to
 * a fixed width so the keys sort as the order. Two writers folding at once write different keys,
 * and every replica reads the same newest record for a card, so the replicas agree without a
 * flag per card to merge. A record every card of which a newer one names is deleted as it is
 * shadowed, so folding and unfolding the same cards over and over keeps one record. Past
 * MAX_FOLD_RECORDS records, the board merges them into two, which keeps what each card reads.
 *
 * ```mermaid
 * flowchart LR
 *   CMD["A command: fold 10,000 cards"] --> PEND["pending: id to folded, in memory"]
 *   PEND -->|"commit"| REC["one record per direction"]
 *   REC --> ROOT["folds root map"]
 *   ROOT --> READ["a card reads the newest record naming it"]
 *   FLAG["the card's own flag"] -->|"no record names it"| READ
 *   REC -->|"every card named by a newer one"| GONE["deleted: shadowed"]
 * ```
 */
import type { LoroDoc } from "loro-crdt";
import { LoroMap } from "loro-crdt";
import { BLOCK_STAMP, type BlockStamp } from "@notorious/protocol";
import { boolean, check, fieldsOf, optional, text } from "@notorious/validation";
import { blockDefinition } from "./blocks/registry.ts";
import { hasRoot } from "./crdt.ts";
import { ITEM_ID } from "./limits.ts";

/**
 * The name of the document's root map that holds the board's fold records.
 */
export const FOLDS_ROOT = "folds";

/**
 * How many records the board keeps before it merges them: a card is looked up in each, newest
 * first, so the number stays small.
 */
export const MAX_FOLD_RECORDS = 32;

/**
 * The most characters one record's ids may hold: 10,000 ids of 64 characters and their commas,
 * the most one command folds. A record with more reads as none.
 */
export const MAX_FOLD_IDS_LENGTH = 10_000 * 65;

/**
 * The widths the counter and the peer are padded to in a key: the largest counter, and the 20
 * digits of the largest 64-bit peer id.
 */
const COUNTER_WIDTH = 12;
const PEER_WIDTH = 20;

/**
 * The largest counter a key holds. A record past it was written by something that is not this
 * build; the next record sits at the limit and the peer breaks the tie.
 */
const MAX_COUNTER = 10 ** COUNTER_WIDTH - 1;

/**
 * A key as written: the counter, the peer and the part (0 to fold, 1 to unfold; 2 and 3 for the
 * two a merge writes).
 */
const KEY = /^(\d{12})-(\d{20})-([0-3])$/;

/**
 * One stored record as read: whether it folds or unfolds, the ids, and the stamp when it has one.
 */
const FOLD_RECORD = fieldsOf({
  collapsed: boolean(),
  ids: text({ max: MAX_FOLD_IDS_LENGTH }),
  stamp: optional(BLOCK_STAMP),
});

/**
 * A fold record read from the document.
 */
export interface FoldRecord {
  /**
   * Its key in the `folds` root map, which orders it.
   */
  readonly key: string;
  readonly counter: number;
  readonly collapsed: boolean;
  /**
   * The ids it names, as a set to look a card up in.
   */
  readonly ids: ReadonlySet<string>;
  /**
   * The ids as stored, which tells a record read before from one written over its key.
   */
  readonly stored: string;
  /**
   * The writer and the time of the command that wrote it, or null for a merge or an undo.
   */
  readonly stamp: BlockStamp | null;
  /**
   * What a card it names reads, held so a lookup allocates nothing.
   */
  readonly state: FoldState;
}

/**
 * What a card reads from the records: whether it is folded and the stamp of the record that says
 * so, or null when that record carries none.
 */
export interface FoldState {
  readonly collapsed: boolean;
  readonly stamp: BlockStamp | null;
}

/**
 * What a card reads from a fold of its own that no record carries yet: folded, or open.
 */
const PENDING_FOLDED: FoldState = Object.freeze({ collapsed: true, stamp: null });
const PENDING_OPEN: FoldState = Object.freeze({ collapsed: false, stamp: null });

/**
 * The key of a record: the counter and the peer padded so the keys sort in the order of the
 * records, and the part.
 */
export function foldKey(counter: number, peer: string, part: 0 | 1 | 2 | 3): string {
  const clamped = Math.min(MAX_COUNTER, Math.max(0, Math.trunc(counter)));
  return `${String(clamped).padStart(COUNTER_WIDTH, "0")}-${
    peer.padStart(PEER_WIDTH, "0")
  }-${part}`;
}

/**
 * The counter a key holds, or undefined for a key this build did not write.
 */
export function counterOfKey(key: string): number | undefined {
  const parts = KEY.exec(key);
  return parts?.[1] === undefined ? undefined : Number(parts[1]);
}

/**
 * Reads one stored record, or undefined for one that is not a record: a key this build did not
 * write, a value of another shape, or ids that are not ids. A record read before under the same
 * key with the same ids is given back as it was, so a record is parsed once however often the
 * board reads the root again.
 */
export function readFoldRecord(
  key: string,
  value: unknown,
  before?: FoldRecord,
): FoldRecord | undefined {
  const counter = counterOfKey(key);
  if (counter === undefined) return undefined;
  const fields = plainOf(value);
  if (fields === undefined) return undefined;
  // The value's own fields are read one by one, as a layer's are: the CRDT hands back an object
  // that is not a plain one, which the shape would refuse.
  const stamp = stampOf(Reflect.get(fields, "stamp"));
  const read = check(FOLD_RECORD, {
    collapsed: Reflect.get(fields, "collapsed"),
    ids: Reflect.get(fields, "ids"),
    ...(stamp === undefined ? {} : { stamp }),
  });
  if (!read.ok) return undefined;
  const { collapsed, ids: stored } = read.value;
  const written = read.value.stamp ?? null;
  if (
    before !== undefined && before.stored === stored && before.collapsed === collapsed &&
    sameStamp(before.stamp, written)
  ) {
    return before;
  }
  const ids = new Set<string>();
  for (const id of stored === "" ? [] : stored.split(",")) {
    // One id that is not an id spoils the record: it was not written by this build.
    if (!ITEM_ID.test(id)) return undefined;
    ids.add(id);
  }
  return recordOf(key, counter, collapsed, ids, stored, written);
}

/**
 * A stored value as an object whose fields can be read, or undefined for a value that is none. A
 * record is written as a value; a map a hostile or hand-built document holds there reads the same.
 */
function plainOf(value: unknown): object | undefined {
  if (value instanceof LoroMap) return value.toJSON();
  return typeof value === "object" && value !== null ? value : undefined;
}

/**
 * A stored stamp as a plain object, or undefined for none; a value that is not an object is given
 * back as it is.
 */
function stampOf(value: unknown): unknown {
  if (value === undefined) return undefined;
  const stored = plainOf(value);
  // Anything stored that is not a stamp is given back as it is, for the shape to refuse.
  if (stored === undefined) return value;
  return {
    kind: Reflect.get(stored, "kind"),
    name: Reflect.get(stored, "name"),
    at: Reflect.get(stored, "at"),
  };
}

/**
 * A record with the state its cards read.
 */
function recordOf(
  key: string,
  counter: number,
  collapsed: boolean,
  ids: ReadonlySet<string>,
  stored: string,
  stamp: BlockStamp | null,
): FoldRecord {
  return { key, counter, collapsed, ids, stored, stamp, state: { collapsed, stamp } };
}

/**
 * Whether two stamps are the same writer at the same time, or both none.
 */
function sameStamp(first: BlockStamp | null, second: BlockStamp | null): boolean {
  if (first === null || second === null) return first === second;
  return first.kind === second.kind && first.name === second.name && first.at === second.at;
}

/**
 * A block as read, with what the folds say of it: folded when the folds say so and its kind folds
 * (a kind that does not fold reads open, whatever is stored, #1506), and its last change as the
 * later of its own stamp and the stamp of the record that folded it. A block the folds do not name
 * is given back as it is.
 */
export function withFold<
  Folding extends {
    readonly kind: string;
    readonly collapsed: boolean;
    readonly edited?: BlockStamp;
  },
>(block: Folding, state: FoldState | undefined): Folding {
  if (state === undefined) return block;
  const collapsed = state.collapsed && blockDefinition(block.kind)?.fields.collapsible === true;
  const stamp = state.stamp;
  const later = stamp !== null && (block.edited === undefined || stamp.at > block.edited.at);
  return { ...block, collapsed, ...(later ? { edited: stamp } : {}) };
}

/**
 * The fold records of one board's document and the folds a command has not written yet.
 */
export class BlockFolds {
  readonly #document: LoroDoc;
  /**
   * The records read from the root map, newest first; null until the first question, and again
   * after `reset`.
   */
  #records: FoldRecord[] | null = null;
  /**
   * Every record held, by key, so one that is read again and found as it was is not parsed again.
   * A record that is deleted is dropped from it, so a board that folds and unfolds 10,000 cards
   * over and over does not keep each round's ids.
   */
  #parsed = new Map<string, FoldRecord>();
  /**
   * What the command in hand folded and unfolded, by card, not yet written.
   */
  readonly #pending = new Map<string, boolean>();

  constructor(document: LoroDoc) {
    this.#document = document;
  }

  /**
   * Forgets the records read, so the next question reads the root map again: after a change the
   * board did not make itself, such as an import or a revert.
   */
  reset(): void {
    this.#records = null;
  }

  /**
   * Whether a command has folds waiting to be written.
   */
  get hasPending(): boolean {
    return this.#pending.size > 0;
  }

  /**
   * How many records the document holds, for the merge and for tests.
   */
  get recordCount(): number {
    return this.#recordsNow().length;
  }

  /**
   * The records, newest first.
   */
  records(): readonly FoldRecord[] {
    return this.#recordsNow();
  }

  /**
   * What card `id` reads from the folds: the command's own pending fold first, then the newest
   * record that names it; undefined when none does and the card's own flag decides.
   */
  stateOf(id: string): FoldState | undefined {
    const pending = this.#pending.get(id);
    if (pending !== undefined) return pending ? PENDING_FOLDED : PENDING_OPEN;
    for (const record of this.#recordsNow()) {
      if (record.ids.has(id)) return record.state;
    }
    return undefined;
  }

  /**
   * Notes that the command folds (or unfolds) card `id`; the last note for a card wins.
   */
  pend(id: string, collapsed: boolean): void {
    this.#pending.set(id, collapsed);
  }

  /**
   * Forgets the folds waiting to be written, for a command that was refused.
   */
  discard(): void {
    this.#pending.clear();
  }

  /**
   * Writes the pending folds as one record for the cards folded and one for the cards unfolded,
   * both stamped with `stamp` and numbered one past the highest record, deletes the records they
   * shadow, and merges the records when there are too many. `exists` tells a card that is still on
   * the board from one that was removed, which a merge leaves out.
   */
  flush(stamp: BlockStamp | null, exists: (id: string) => boolean): void {
    if (this.#pending.size === 0) return;
    const folded: string[] = [];
    const unfolded: string[] = [];
    for (const [id, collapsed] of this.#pending) (collapsed ? folded : unfolded).push(id);
    const existing = this.#recordsNow();
    const counter = Math.min(MAX_COUNTER, (existing[0]?.counter ?? 0) + 1);
    const root = this.#document.getMap(FOLDS_ROOT);
    const written: FoldRecord[] = [];
    for (const [ids, collapsed, part] of [[folded, true, 0], [unfolded, false, 1]] as const) {
      if (ids.length > 0) written.push(this.#write(root, counter, ids, collapsed, part, stamp));
    }
    // A record is shadowed only by a record numbered above it, which the counter at its largest
    // cannot promise.
    const shadowed = counter > (existing[0]?.counter ?? 0)
      ? existing.filter((record) => this.#shadows(record))
      : [];
    for (const record of shadowed) {
      root.delete(record.key);
      this.#parsed.delete(record.key);
    }
    const kept = existing.filter((record) => !shadowed.includes(record));
    this.#pending.clear();
    this.#records = sortNewestFirst([...written, ...kept]);
    if (this.#records.length > MAX_FOLD_RECORDS) this.#merge(root, exists);
  }

  /**
   * Writes one record into `root` and returns it as read back.
   */
  #write(
    root: LoroMap,
    counter: number,
    ids: readonly string[],
    collapsed: boolean,
    part: 0 | 1 | 2 | 3,
    stamp: BlockStamp | null,
  ): FoldRecord {
    const key = foldKey(counter, this.#document.peerIdStr, part);
    const stored = ids.join(",");
    root.set(key, { collapsed, ids: stored, ...(stamp === null ? {} : { stamp }) });
    const record = recordOf(
      key,
      counterOfKey(key) ?? counter,
      collapsed,
      new Set(ids),
      stored,
      stamp,
    );
    this.#parsed.set(key, record);
    return record;
  }

  /**
   * Whether the pending folds name every card of `record`, so a newer record says all it did.
   */
  #shadows(record: FoldRecord): boolean {
    if (record.ids.size > this.#pending.size) return false;
    for (const id of record.ids) if (!this.#pending.has(id)) return false;
    return true;
  }

  /**
   * Replaces every record by two: the cards that read folded and the cards that read open, as the
   * records say now, leaving out a card that is no longer on the board. Neither carries a stamp,
   * since the cards come from many commands. The two sit at the counter the records held
   * before the command that triggered the merge, so a record another writer adds meanwhile above
   * it is not overruled by the merge, and a record added after seeing the merge is above it.
   */
  #merge(root: LoroMap, exists: (id: string) => boolean): void {
    const records = this.#recordsNow();
    const final = new Map<string, boolean>();
    for (const record of [...records].reverse()) {
      for (const id of record.ids) final.set(id, record.collapsed);
    }
    const counter = Math.max(0, (records[0]?.counter ?? 1) - 1);
    for (const record of records) {
      root.delete(record.key);
      this.#parsed.delete(record.key);
    }
    const folded: string[] = [];
    const unfolded: string[] = [];
    for (const [id, collapsed] of final) {
      if (exists(id)) (collapsed ? folded : unfolded).push(id);
    }
    const merged: FoldRecord[] = [];
    for (const [ids, collapsed, part] of [[folded, true, 2], [unfolded, false, 3]] as const) {
      if (ids.length > 0) merged.push(this.#write(root, counter, ids, collapsed, part, null));
    }
    this.#records = sortNewestFirst(merged);
  }

  /**
   * The records, read from the root map when they are not held.
   */
  #recordsNow(): FoldRecord[] {
    if (this.#records !== null) return this.#records;
    const records: FoldRecord[] = [];
    if (hasRoot(this.#document, FOLDS_ROOT)) {
      const root = this.#document.getMap(FOLDS_ROOT);
      for (const key of root.keys()) {
        const record = readFoldRecord(key, root.get(key), this.#parsed.get(key));
        if (record !== undefined) records.push(record);
      }
    }
    this.#parsed = new Map(records.map((record) => [record.key, record]));
    this.#records = sortNewestFirst(records);
    return this.#records;
  }
}

/**
 * The records with the newest first: the order of their keys, highest first.
 */
function sortNewestFirst(records: readonly FoldRecord[]): FoldRecord[] {
  return [...records].sort((first, second) => (first.key < second.key ? 1 : -1));
}
