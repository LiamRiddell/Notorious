/**
 * @module
 * Reads a board's history one change at a time, for the history worker's replay index
 * (docs/architecture/core.md, History and replay). This file and the schema modules beside it
 * are the only code that touches Loro; what it hands out is plain data.
 *
 * Loro can check a document out at any past version, but going back is slow on a large board:
 * measured on a 10,000-block board with 5,200 changes, a checkout to a random point took 20 ms
 * at the median and seconds at the 95th percentile, because Loro works backwards from the
 * current state. Going forwards is cheap (about 0.01 ms a change). So the reader replays the
 * history forwards once, change by change, into a fresh document, and reports what each
 * change did to each block and connector. The replay index keeps that as plain data, which
 * answers any point in either direction without Loro (ADR-0040).
 *
 * A block is read with every field the board reads (ADR-0175): its board link's target, its
 * layer, and the tags it carries, read against the board's tags at that change as the board reads
 * them. Its text is reported with its marks and list lines (ADR-0121), so an earlier version is
 * drawn and copied formatted as it was. A change to the board's tags (a tag added, renamed or removed) changes how every block
 * storing that tag reads, so the reader keeps which blocks store each tag and reports them with
 * that change.
 *
 * Changes are read in Lamport order, which never puts a change before one it depends on, with
 * the peer id breaking ties, so every device reads the same history in the same order. The
 * board after change `i` is the board at the version made of changes `0..i`.
 *
 * A thinned board (ADR-0064) holds its history only after a cut: the board at the cut is kept
 * whole and the changes before it are gone. Loro cannot copy such a board into a fresh
 * document, since the fresh one would lack what the changes after the cut build on, so the
 * reader checks the board itself out at the cut and then one change further at a time, and
 * asks Loro for the difference each step made. `start` names the cut, and `rootChange` gives
 * the board at the cut as one change, for a replay with no archive of what came before.
 *
 * ```mermaid
 * flowchart LR
 *   BYTES["History bytes"] --> SOURCE["Source document"]
 *   SOURCE -->|"one change at a time,<br/>in Lamport order"| CURSOR["Fresh document"]
 *   CURSOR -->|"events: what it touched"| READ["Read those blocks<br/>and connectors"]
 *   CURSOR -->|"a tag of the board changed"| CARRIERS["The blocks storing it"]
 *   CARRIERS --> READ
 *   READ --> CHANGE["HistoryChange<br/>plain data"]
 * ```
 */
import { DisposedError } from "@notorious/validation/errors";
import {
  type Diff,
  type Frontiers,
  LoroDoc,
  type LoroEventBatch,
  LoroMap,
  LoroText,
  type Path,
  type PeerID,
} from "loro-crdt";
import type { Block } from "./blocks/block.ts";
import type { TextFormat } from "./blocks/textMarks.ts";
import {
  type ConnectorAnchor,
  type ConnectorLabel,
  type ConnectorStyle,
  type ConnectorTarget,
  type Layer,
  type Tag,
  type Waypoint,
} from "@notorious/protocol";
import { ITEM_ID } from "./limits.ts";
import { readBlock } from "./board.ts";
import { richTextOf } from "./boardTextChecks.ts";
import { FIRST_INDENT_KEY, FIRST_LIST_KEY, readFormat, RICH_KEY } from "./richText.ts";
import { STYLE_KEY_PREFIX } from "./boardStyles.ts";
import {
  comparePeerIds,
  CrdtDocument,
  CrdtError,
  type CrdtVersion,
  hasRoot,
  loroOf,
  versionRecord,
  versionVectorOf,
} from "./crdt.ts";
import { readSchema } from "./schema.ts";
import { LAYER_KEY, LAYERS_ROOT, readLayer } from "./boardLayers.ts";
import { REACTION_KEY_PREFIX, withReactions } from "./blockReactions.ts";
import { BlockFolds, FOLDS_ROOT, withFold } from "./blockFolds.ts";
import {
  documentTags,
  readTag,
  storedTagsOf,
  TAG_KEY_PREFIX,
  TAGS_ROOT,
  withCarriedTags,
} from "./boardTags.ts";
import { blockOfBoxKey, BoardBoxes, BOXES_ROOT, type StoredBox } from "./blockBoxes.ts";
import { readConnector } from "./historyConnectors.ts";

/**
 * A block's fields at a point in history, its text and how that is formatted apart (both are
 * reported only when they change, so a move does not copy a long note).
 */
export type HistoryBlock = Omit<Block, "text" | "marks" | "lines">;

/**
 * A connector's fields at a point in history. Whether its ends exist is for the reader of the
 * history to decide at that point.
 */
export interface HistoryConnector {
  /**
   * The block each end attaches to, or a free end's point on the board (ADR-0089).
   */
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
  /**
   * The text of its first label along the line, or `""` with none.
   */
  readonly label: string;
  /**
   * Its labels along the line (ADR-0176), left out when it has none.
   */
  readonly labels?: ConnectorLabel[];
  /**
   * The points its line bends through (ADR-0198), left out when it has none.
   */
  readonly waypoints?: Waypoint[];
  /**
   * Its stacking key, or `""` when it has none or a malformed one.
   */
  readonly z: string;
  /**
   * Where each end attaches (ADR-0083), `auto` for one that holds no anchor.
   */
  readonly fromAnchor: ConnectorAnchor;
  readonly toAnchor: ConnectorAnchor;
  /**
   * How it is drawn (ADR-0100), the fields it sets; left out by a piece written before
   * connectors had styles, which reads every field as its default.
   */
  readonly style?: ConnectorStyle;
}

/**
 * What one change did.
 */
export interface HistoryChange {
  /**
   * The change's id: the writer's peer id (decimal text), its first counter and how many
   * operations it holds. The version after a prefix of the history is, per peer, the highest
   * `counter + length` among its changes in that prefix.
   */
  readonly peer: string;
  readonly counter: number;
  readonly length: number;
  /**
   * When it was made, in ms since the epoch on the writer's clock; 0 when not recorded.
   */
  readonly time: number;
  /**
   * The change's commit message as the writer recorded it, or null.
   */
  readonly message: string | null;
  /**
   * Each block it touched, as it is after the change, or null when the block is gone (or is a
   * kind this build does not read).
   */
  readonly blocks: ReadonlyMap<string, HistoryBlock | null>;
  /**
   * The text of each block whose text or formatting it changed, as the text is after the change.
   */
  readonly texts: ReadonlyMap<string, string>;
  /**
   * The marks and list lines of each text in `texts` that has any (ADR-0121). A block in `texts`
   * and not here has plain text after the change. Left out when no text it changed has any.
   */
  readonly formats?: ReadonlyMap<string, TextFormat>;
  /**
   * Each connector it touched, as it is after the change, or null when it is gone.
   */
  readonly connectors: ReadonlyMap<string, HistoryConnector | null>;
  /**
   * Each of the board's tags it added, renamed, recolored or removed, as it is after the change,
   * or null when it is gone (#834): what taking a thread's work back names a tag by. Left out
   * by a change that touched none, and by a change read from the archive, which keeps no tags of
   * the board.
   */
  readonly tags?: ReadonlyMap<string, Tag | null>;
  /**
   * Each of the board's layers it added, changed or removed, as it is after the change, or null
   * when it is gone, left out as `tags` is.
   */
  readonly layers?: ReadonlyMap<string, Layer | null>;
}

/**
 * A change as the reader describes it: its id, time and message.
 */
interface DescribedSpan {
  readonly peer: string;
  readonly counter: number;
  readonly length: number;
  readonly time: number;
  readonly message: string | null;
}

/**
 * One change in the order the reader replays them.
 */
interface ChangeSpan extends DescribedSpan {
  readonly peer: PeerID;
  readonly lamport: number;
}

/**
 * What the events of one replayed change touched, by id: blocks, block texts, connectors, and
 * the board's tags and layers.
 */
interface Touched {
  readonly blocks: Set<string>;
  readonly texts: Set<string>;
  readonly connectors: Set<string>;
  readonly tags: Set<string>;
  readonly layers: Set<string>;
  /**
   * Holds an entry when the change touched the board's fold records (ADR-0344).
   */
  readonly folds: Set<string>;
}

/**
 * A block as the reader read it, and the ids of the tags it stores as carried, whether or not the
 * board has them.
 */
interface ReadBlock {
  readonly block: HistoryBlock;
  readonly carried: readonly string[];
}

/**
 * What a change did to the blocks it touched, as `HistoryChange` names it.
 */
type DescribedBlocks = Pick<HistoryChange, "blocks" | "texts" | "formats">;

/**
 * The keys of a block that say how its text reads: whether it was ever marked, its first line's
 * list, which has no line break before it to hold one, and its kind, which says what it takes.
 */
const FORMAT_KEYS: readonly string[] = ["kind", RICH_KEY, FIRST_LIST_KEY, FIRST_INDENT_KEY];

/**
 * What a reader used after `free` says.
 */
const FREED = "BoardHistoryReader used after it was freed";

/**
 * Replays a board's history forwards, a few changes at a time.
 */
export class BoardHistoryReader {
  #source: LoroDoc;
  readonly #start: CrdtVersion;
  #order: readonly ChangeSpan[];
  readonly #rootTime: number;
  readonly #touched: Touched = {
    blocks: new Set(),
    texts: new Set(),
    connectors: new Set(),
    tags: new Set(),
    layers: new Set(),
    folds: new Set(),
  };
  /**
   * The fold records of each document the reader describes a change at (ADR-0344).
   */
  readonly #foldViews = new WeakMap<LoroDoc, BlockFolds>();
  /**
   * Whether each card named by the fold records read folded, as of the last change that touched
   * them, so the next such change names the cards whose fold it changed.
   */
  #foldedBefore = new Map<string, boolean>();
  /**
   * The board's tags at the version read so far, in name order, or null until a block carrying a
   * tag needs them; dropped whenever a change touches the board's tags.
   */
  #boardTags: Tag[] | null = null;
  /**
   * For each tag id, every block read that stores it as carried (ADR-0175): the blocks whose tags
   * read differently when the board adds, renames or removes that tag. Null for a thinned board
   * until a change first touches the board's tags, when the board at that version is read for
   * them, since the blocks it held at the cut were never read.
   */
  #carriers: Map<string, Set<string>> | null;
  /**
   * The fresh document a whole history is replayed into, or null for a thinned board, which is
   * stepped through by checking the source itself out.
   */
  readonly #cursor: LoroDoc | null;
  readonly #unsubscribe: () => void;
  /**
   * For a thinned board: the cut, the version reached so far and where the source is checked
   * out.
   */
  readonly #root: Frontiers;
  readonly #reached: Map<string, number>;
  #at: Frontiers;
  #next = 0;
  #freed = false;

  private constructor(source: LoroDoc) {
    this.#source = source;
    const thinned = source.isShallow();
    this.#root = thinned ? source.shallowSinceFrontiers() : [];
    this.#start = thinned ? versionRecord(source.frontiersToVV(this.#root)) : {};
    const { order, rootTime } = changeOrder(source, this.#start);
    this.#order = order;
    this.#rootTime = rootTime;
    this.#reached = new Map(Object.entries(this.#start));
    this.#at = this.#root;
    // A whole history starts from the empty board, so every carrier is read as it appears.
    this.#carriers = thinned ? null : new Map();
    if (thinned) {
      source.checkout(this.#root);
      this.#cursor = null;
      this.#unsubscribe = () => {};
      return;
    }
    const cursor = new LoroDoc();
    this.#cursor = cursor;
    this.#unsubscribe = cursor.subscribe((batch) => this.#note(batch));
  }

  /**
   * A reader over a board's history, given as Loro snapshot or update bytes. Bytes that are
   * not a readable change set throw a `CrdtError`; a document that is not a board, or one a
   * newer Notorious made, throws a `SchemaError`.
   */
  static open(bytes: Uint8Array): BoardHistoryReader {
    const document = CrdtDocument.create();
    document.import(bytes);
    readSchema(document);
    return new BoardHistoryReader(loroOf(document));
  }

  /**
   * How many changes the history holds (after its start, for a thinned board).
   */
  get total(): number {
    return this.#order.length;
  }

  /**
   * True once every change has been read.
   */
  get done(): boolean {
    return this.#next >= this.#order.length;
  }

  /**
   * The version the history starts at: empty for a board that holds its whole history, the
   * cut for a thinned one (ADR-0064).
   */
  get start(): CrdtVersion {
    return this.#start;
  }

  /**
   * For a thinned board, the board at its cut as one change: every block, text and connector
   * it held, timed at the latest change the cut holds. Null for a board that holds its whole
   * history, which starts empty. The change names no operations (`length` 0), since the
   * version after it is `start`, not one change's end.
   */
  rootChange(): HistoryChange | null {
    if (this.#freed) throw new DisposedError({ message: FREED });
    if (this.#cursor !== null) return null;
    this.#clearTouched();
    this.#source.checkout(this.#root);
    // The tags read here are those at the cut, not at the version reached. Carriers found at the
    // cut would miss blocks tagged since, so a reader that has not found them yet still finds
    // them later, at the version it reached.
    this.#boardTags = null;
    const carriers = this.#carriers;
    try {
      const blocks = this.#source.getMap("blocks");
      const connectors = this.#source.getMap("connectors");
      for (const id of blocks.keys()) {
        this.#touched.blocks.add(id);
        this.#touched.texts.add(id);
      }
      for (const id of connectors.keys()) this.#touched.connectors.add(id);
      // Every tag and layer the board held at the cut, so the board's lists are known from it.
      for (const id of rootKeys(this.#source, TAGS_ROOT)) this.#touched.tags.add(id);
      for (const id of rootKeys(this.#source, LAYERS_ROOT)) this.#touched.layers.add(id);
      this.#touched.folds.add("*");
      const span = { peer: "0", counter: 0, length: 0, time: this.#rootTime, message: null };
      return this.#describe(span, this.#source);
    } finally {
      this.#source.checkout(this.#at);
      this.#foldViews.get(this.#source)?.reset();
      this.#boardTags = null;
      if (carriers === null) this.#carriers = null;
    }
  }

  /**
   * Reads the next changes, at most `limit` of them, in order.
   */
  read(limit: number): HistoryChange[] {
    if (this.#freed) throw new DisposedError({ message: FREED });
    const out: HistoryChange[] = [];
    while (out.length < limit && this.#next < this.#order.length) {
      const span = this.#order[this.#next];
      if (span === undefined) break;
      this.#next++;
      this.#clearTouched();
      if (this.#cursor === null) {
        this.#stepThinned(span);
        out.push(this.#describe(span, this.#source));
        continue;
      }
      // Loro delivers an import's events before `import` returns, so the touched sets hold
      // exactly this change's effects when it does.
      this.#cursor.import(this.#source.export({
        mode: "updates-in-range",
        spans: [{ id: { peer: span.peer, counter: span.counter }, len: span.length }],
      }));
      out.push(this.#describe(span, this.#cursor));
    }
    return out;
  }

  /**
   * How many changes have been read so far.
   */
  get position(): number {
    return this.#next;
  }

  /**
   * Takes the board's history again as `bytes` now hold it, so `read` goes on with the changes
   * made since (ADR-0143). Answers true when the history only grew: every change already read
   * is still at its place in the order, so what was read stays true and the new changes come
   * after it. Answers false, changing nothing, when it did not: a change synced in that sorts
   * before one already read, a board thinned since, or a board read thinned to begin with; the
   * caller then reads the history afresh. Bytes that are not a board's history throw as `open`
   * does.
   */
  extend(bytes: Uint8Array): boolean {
    if (this.#freed) throw new DisposedError({ message: FREED });
    const document = CrdtDocument.create();
    document.import(bytes);
    readSchema(document);
    const source = loroOf(document);
    if (this.#cursor === null || source.isShallow()) {
      source.free();
      return false;
    }
    const { order } = changeOrder(source, this.#start);
    // Only what was read must stay put; a change not yet read may move without harm.
    const kept = this.#order.slice(0, this.#next).every((span, place) => {
      const now = order[place];
      return now !== undefined && now.peer === span.peer && now.counter === span.counter &&
        now.length === span.length;
    });
    if (!kept) {
      source.free();
      return false;
    }
    this.#source.free();
    this.#source = source;
    this.#order = order;
    return true;
  }

  /**
   * Frees the documents. The reader cannot be used afterwards.
   */
  free(): void {
    if (this.#freed) return;
    this.#freed = true;
    this.#unsubscribe();
    this.#cursor?.free();
    this.#source.free();
  }

  #clearTouched(): void {
    this.#touched.blocks.clear();
    this.#touched.texts.clear();
    this.#touched.connectors.clear();
    this.#touched.tags.clear();
    this.#touched.layers.clear();
    this.#touched.folds.clear();
  }

  /**
   * Checks a thinned board out one change further and notes what the step touched. A checkout
   * reports no events as it returns, so Loro is asked for the difference between the two
   * versions instead, and each changed container's path is read at the new version.
   */
  #stepThinned(span: ChangeSpan): void {
    const end = span.counter + span.length;
    if (end > (this.#reached.get(span.peer) ?? 0)) this.#reached.set(span.peer, end);
    const vector = versionVectorOf(Object.fromEntries(this.#reached));
    if (vector === null) throw new CrdtError("corrupt", "the history names a writer oddly");
    const next = this.#source.vvToFrontiers(vector);
    const difference = this.#source.diff(this.#at, next, false);
    this.#source.checkout(next);
    this.#at = next;
    for (const [container, diff] of difference) {
      // A container gone by the new version has no path; its block's removal is in the
      // difference of the map that held it.
      const path = this.#source.getPathToContainer(container);
      if (path !== undefined) this.#noteOne(path, diff);
    }
  }

  /**
   * Records which blocks, texts and connectors a batch of events touched.
   */
  #note(batch: LoroEventBatch): void {
    for (const event of batch.events) this.#noteOne(event.path, event.diff);
  }

  /**
   * Records what one change to one container touched. A change to a root map names the
   * entries added or removed; a nested change's path names the entry it is inside.
   */
  #noteOne(path: Path, diff: Diff): void {
    const [root, key, field] = path;
    if (root === FOLDS_ROOT) {
      this.#touched.folds.add("*");
      return;
    }
    if (root === TAGS_ROOT || root === LAYERS_ROOT) {
      this.#noteEntries(root === TAGS_ROOT ? this.#touched.tags : this.#touched.layers, key, diff);
      return;
    }
    // A box moved or resized names its block by the key it is kept under (blockBoxes.ts).
    if (root === BOXES_ROOT && key === undefined && diff.type === "map") {
      for (const name of Object.keys(diff.updated)) {
        const block = blockOfBoxKey(name);
        if (block !== null) this.#touched.blocks.add(block);
      }
      return;
    }
    if (root !== "blocks" && root !== "connectors") return;
    const into = root === "blocks" ? this.#touched.blocks : this.#touched.connectors;
    if (key === undefined) {
      if (diff.type !== "map") return;
      for (const name of Object.keys(diff.updated)) {
        into.add(name);
        // A block added or replaced brings its text with it.
        if (root === "blocks") this.#touched.texts.add(name);
      }
      return;
    }
    if (typeof key !== "string") return;
    into.add(key);
    if (root !== "blocks") return;
    // A mark is an edit of the text itself; the rest of a text's format is in the block's own keys.
    const formatted = field === undefined && diff.type === "map" &&
      FORMAT_KEYS.some((name) => Object.hasOwn(diff.updated, name));
    if (field === "text" || formatted) this.#touched.texts.add(key);
  }

  /**
   * Records which of the board's tags or layers one change to their root map touched: the
   * entries a change to the map itself names, or the entry a nested change is inside.
   */
  #noteEntries(into: Set<string>, key: unknown, diff: Diff): void {
    if (typeof key === "string") {
      into.add(key);
      return;
    }
    if (key !== undefined || diff.type !== "map") return;
    for (const id of Object.keys(diff.updated)) into.add(id);
  }

  #describe(span: DescribedSpan, from: LoroDoc): HistoryChange {
    const connectorsMap = from.getMap("connectors");
    const connectors = new Map<string, HistoryConnector | null>();
    const { blocks, texts, formats } = this.#describeBlocks(from, this.#foldsAt(from));
    const tags = entriesOf(from, TAGS_ROOT, this.#touched.tags, readTag);
    const layers = entriesOf(from, LAYERS_ROOT, this.#touched.layers, readLayer);
    for (const id of this.#touched.connectors) {
      if (!ITEM_ID.test(id)) continue;
      const value = connectorsMap.get(id);
      connectors.set(id, value instanceof LoroMap ? readConnector(value) : null);
    }
    return {
      peer: span.peer,
      counter: span.counter,
      length: span.length,
      time: span.time,
      message: span.message,
      blocks,
      texts,
      ...(formats === undefined ? {} : { formats }),
      connectors,
      ...(tags.size === 0 ? {} : { tags }),
      ...(layers.size === 0 ? {} : { layers }),
    };
  }

  /**
   * Each block the change touched as it now is, with its text and format only when the change
   * touched either, and each block whose tags read differently because the change touched the board's
   * tags (ADR-0175), as it now is.
   */
  #describeBlocks(from: LoroDoc, folds: BlockFolds): DescribedBlocks {
    const blocksMap = from.getMap("blocks");
    const boxes = new BoardBoxes(from);
    const blocks = new Map<string, HistoryBlock | null>();
    const texts = new Map<string, string>();
    const formats = new Map<string, TextFormat>();
    if (this.#touched.tags.size > 0) this.#boardTags = null;
    const tags = (): readonly Tag[] => (this.#boardTags ??= documentTags(from));
    for (const id of this.#touched.blocks) {
      if (!ITEM_ID.test(id)) continue;
      const value = blocksMap.get(id);
      const fields = value instanceof LoroMap
        ? this.#readBlock(id, value, boxes.of(id), { tags, folds })
        : null;
      blocks.set(id, fields);
      if (!(value instanceof LoroMap) || fields === null || !this.#touched.texts.has(id)) continue;
      const body = value.get("text");
      texts.set(id, body instanceof LoroText ? body.toString() : "");
      const format = readFormat(value, richTextOf(fields.kind));
      if (format.marks !== undefined || format.lines !== undefined) formats.set(id, format);
    }
    for (const id of this.#retagged(blocksMap)) {
      // A carrier gone by now was reported when it went.
      const value = blocks.has(id) ? undefined : blocksMap.get(id);
      if (value instanceof LoroMap) {
        blocks.set(id, this.#readBlock(id, value, boxes.of(id), { tags, folds }));
      }
    }
    return { blocks, texts, ...(formats.size === 0 ? {} : { formats }) };
  }

  /**
   * A block read with its tags against the board's, noting the tags it stores as carried.
   */
  #readBlock(
    id: string,
    value: LoroMap,
    box: StoredBox,
    { tags, folds }: { readonly tags: () => readonly Tag[]; readonly folds: BlockFolds },
  ): HistoryBlock | null {
    const read = readFields(id, value, tags, box);
    if (read === null) return null;
    const carriers = this.#carriers;
    // A card reads folded as the fold records say, else as its own flag (ADR-0344).
    const block = withFold(read.block, folds.stateOf(id));
    if (carriers === null) return block;
    for (const tag of read.carried) addCarrier(carriers, tag, id);
    return block;
  }

  /**
   * The fold records of the document `from` the change is described at. When the change touched
   * them, they are read again, and each card whose fold it changed is read again too.
   */
  #foldsAt(from: LoroDoc): BlockFolds {
    let folds = this.#foldViews.get(from);
    if (folds === undefined) {
      folds = new BlockFolds(from);
      this.#foldViews.set(from, folds);
    }
    if (this.#touched.folds.size === 0) return folds;
    folds.reset();
    const now = new Map<string, boolean>();
    for (const record of [...folds.records()].reverse()) {
      for (const id of record.ids) now.set(id, record.collapsed);
    }
    const blocks = from.getMap("blocks");
    for (const id of new Set([...now.keys(), ...this.#foldedBefore.keys()])) {
      const block = blocks.get(id);
      if (!(block instanceof LoroMap)) continue;
      // A card no record names reads as its own flag, so unfolding an open card changes nothing.
      const flag = block.get("collapsed") === true;
      if ((now.get(id) ?? flag) !== (this.#foldedBefore.get(id) ?? flag)) {
        this.#touched.blocks.add(id);
      }
    }
    this.#foldedBefore = now;
    return folds;
  }

  /**
   * The blocks that store as carried any tag the change touched, found from the carriers read so
   * far, or for a thinned board the first time from every block the board holds now.
   */
  #retagged(blocksMap: LoroMap): Set<string> {
    const found = new Set<string>();
    if (this.#touched.tags.size === 0) return found;
    this.#carriers ??= carriersOf(blocksMap);
    for (const tag of this.#touched.tags) {
      for (const id of this.#carriers.get(tag) ?? []) found.add(id);
    }
    return found;
  }
}

/**
 * The keys of one of the document's root maps, or none when the document has no such map. The
 * map is asked for only when it is there, since asking records it.
 */
function rootKeys(document: LoroDoc, root: string): string[] {
  return hasRoot(document, root) ? document.getMap(root).keys() : [];
}

/**
 * Each of `ids` as `read` reads its entry in the root map `root`, or null when it has none or one
 * that does not read: the board's tags or layers a change touched, as they are after it.
 */
export function entriesOf<Entry>(
  document: LoroDoc,
  root: string,
  ids: ReadonlySet<string>,
  read: (id: string, value: unknown) => Entry | undefined,
): Map<string, Entry | null> {
  const entries = new Map<string, Entry | null>();
  if (ids.size === 0) return entries;
  const map = hasRoot(document, root) ? document.getMap(root) : null;
  for (const id of ids) entries.set(id, map === null ? null : read(id, map.get(id)) ?? null);
  return entries;
}

/**
 * Adds block `id` to the carriers of tag `tag`.
 */
function addCarrier(carriers: Map<string, Set<string>>, tag: string, id: string): void {
  const blocks = carriers.get(tag);
  if (blocks === undefined) carriers.set(tag, new Set([id]));
  else blocks.add(id);
}

/**
 * For each tag id, every block of `blocksMap` that stores it as carried, read block by block and
 * key by key, so an id such as `__proto__` stays an ordinary key.
 */
export function carriersOf(blocksMap: LoroMap): Map<string, Set<string>> {
  const carriers = new Map<string, Set<string>>();
  for (const id of blocksMap.keys()) {
    const value = blocksMap.get(id);
    if (!ITEM_ID.test(id) || !(value instanceof LoroMap)) continue;
    for (const tag of storedTagsOf(tagKeysOf(value))) addCarrier(carriers, tag, id);
  }
  return carriers;
}

/**
 * A block's tag keys and what each holds, as a plain value `storedTagsOf` reads.
 */
function tagKeysOf(value: LoroMap): Record<string, unknown> {
  const keys: Record<string, unknown> = {};
  for (const key of value.keys()) {
    if (key.startsWith(TAG_KEY_PREFIX)) keys[key] = value.get(key);
  }
  return keys;
}

/**
 * A change as the history reader orders it, without what it did: its writer, its operations
 * and its time in milliseconds (0 when not recorded).
 */
export interface HistorySpan {
  readonly peer: string;
  readonly counter: number;
  readonly length: number;
  readonly time: number;
}

/**
 * A board's history as the reader would replay it, without replaying it: where it starts
 * (empty for a whole history, the cut for a thinned board), every change after that in the
 * reader's order, and the latest time among the changes the start holds whole (0 for none).
 * Cheap: it lists the changes Loro keeps and reads none of them.
 */
export function historySpans(
  document: CrdtDocument,
): { start: CrdtVersion; order: HistorySpan[]; startTime: number } {
  const source = loroOf(document);
  source.commit();
  const start = source.isShallow()
    ? versionRecord(source.frontiersToVV(source.shallowSinceFrontiers()))
    : {};
  const { order, rootTime } = changeOrder(source, start);
  return {
    start,
    order: order.map(({ peer, counter, length, time }) => ({ peer, counter, length, time })),
    startTime: rootTime,
  };
}

/**
 * Every change in the document after `start`, in the order the reader replays them, and the
 * latest time among the changes `start` holds whole. A change that straddles `start` (Loro may
 * keep a little more history than a cut asks for) keeps only its operations after it.
 */
function changeOrder(
  source: LoroDoc,
  start: CrdtVersion,
): { order: ChangeSpan[]; rootTime: number } {
  const order: ChangeSpan[] = [];
  let rootTime = 0;
  for (const [peer, changes] of source.getAllChanges()) {
    const held = start[peer] ?? 0;
    for (const change of changes) {
      const time = readChangeTime(change.timestamp);
      // A change the start holds whole only dates the start.
      const end = change.counter + change.length;
      if (end <= held) {
        rootTime = Math.max(rootTime, time);
        continue;
      }
      // The rest are kept from where the start ends, each operation keeping its Lamport time.
      const counter = Math.max(change.counter, held);
      order.push({
        peer,
        counter,
        length: end - counter,
        lamport: change.lamport + (counter - change.counter),
        time,
        message: typeof change.message === "string" ? change.message : null,
      });
    }
  }
  // Lamport order, then the peer id, so every device reads the same history in the same order.
  order.sort((left, right) =>
    left.lamport - right.lamport || comparePeerIds(left.peer, right.peer) ||
    left.counter - right.counter
  );
  return { order, rootTime };
}

/**
 * A change's time in milliseconds from the seconds Loro recorded, or 0 when it is not a time a
 * history can carry: not a number, not after the epoch, or so far ahead that its milliseconds
 * are past 2^53 and no longer a whole number every reader agrees on (#837). A hostile or broken
 * device can stamp a change with any number; read as it is, one such change made every replay
 * frame at or after it, and the timeline page holding it, fail.
 */
export function readChangeTime(seconds: unknown): number {
  if (typeof seconds !== "number" && typeof seconds !== "bigint") return 0;
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return 0;
  const time = Math.round(value * 1000);
  return Number.isSafeInteger(time) ? time : 0;
}

/**
 * A block's fields read one by one, so its text (which may be long) is not copied, with the tags
 * it carries read against the board's tags as the board reads them (ADR-0175). `boardTags` is
 * asked only for a block that stores a tag.
 */
function readFields(
  id: string,
  value: LoroMap,
  boardTags: () => readonly Tag[],
  box?: StoredBox,
): ReadBlock | null {
  const stored: Record<string, unknown> = {
    kind: value.get("kind"),
    title: value.get("title"),
    parent: value.get("parent"),
    collapsed: value.get("collapsed"),
    z: value.get("z"),
    locked: value.get("locked"),
    lockedBy: value.get("lockedBy"),
    target: value.get("target"),
    preset: value.get("preset"),
    contentHidden: value.get("contentHidden"),
    clip: value.get("clip"),
    rotation: value.get("rotation"),
    flipX: value.get("flipX"),
    flipY: value.get("flipY"),
    href: value.get("href"),
    folded: value.get("folded"),
    frameOrder: value.get("frameOrder"),
    points: value.get("points"),
    image: value.get("image"),
    [LAYER_KEY]: value.get(LAYER_KEY),
  };
  // Only the style and tag keys the block holds are read, one by one like its other fields;
  // readBlock keeps those of the style fields its kind takes.
  for (const key of value.keys()) {
    if (
      key.startsWith(STYLE_KEY_PREFIX) || key.startsWith(TAG_KEY_PREFIX) ||
      key.startsWith(REACTION_KEY_PREFIX)
    ) {
      stored[key] = value.get(key);
    }
  }
  const block = readBlock(id, stored, box);
  if (block === undefined) return null;
  const { text: _text, marks: _marks, lines: _lines, ...fields } = block;
  const carried = storedTagsOf(stored);
  // Reactions are read as the board reads them (#894, ADR-0184), so a replay shows them as they
  // stood after the change.
  const reacted = withReactions(fields, stored);
  return {
    block: carried.length === 0 ? reacted : withCarriedTags(reacted, carried, boardTags()),
    carried,
  };
}
