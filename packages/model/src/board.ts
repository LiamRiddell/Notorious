/**
 * @module
 *
 * The board: one board's blocks, connectors and layers, read and changed through checked edits.
 */
import { LoroMap, LoroText } from "loro-crdt";
import { CrdtDocument, loroOf } from "./crdt.ts";
import {
  AUTO_ANCHOR,
  BLOCK_AUTHOR,
  BLOCK_KINDS,
  BLOCK_STAMP,
  BLOCK_VOTES,
  type BlockKind,
  BOARD_ID_PATTERN,
  type ConnectorAnchor,
  type ConnectorEnd,
  type ConnectorTarget,
  DEFAULT_LAYER_ID,
  FREE_END,
  IMAGE_ASSET,
  LOCK_OWNER,
  MAX_HREF,
  pulse,
  readHref,
  readTarget,
  STACK_KEY_PATTERN,
  storedAnchor,
  storedTarget,
  STROKE_POINTS,
  type Tag,
} from "@notorious/protocol";
import {
  boolean,
  check,
  fieldsOf,
  nullable,
  number,
  oneOf,
  ownField,
  text,
  withFallback,
} from "@notorious/validation";
import type { Block } from "./blocks/block.ts";
import { storedTagsOf } from "./boardTags.ts";
import { blockDefinition, holdsBlocks, isBlockKind } from "./blocks/registry.ts";
import { settleParents } from "./parentSettling.ts";
import { readStyle } from "./blocks/style.ts";
import {
  boxed,
  drawnOf,
  flipsOf,
  framingOf,
  rotationOf,
  stampsOf,
  withinLimits,
} from "./blockReadParts.ts";
import { CONTENT_KEY, readContentPointer } from "./blocks/contentPointer.ts";
import { BOARD_SCHEMA, readSchema } from "./schema.ts";
import { ITEM_ID, MAX_COORDINATE } from "./limits.ts";
import { withReactions } from "./blockReactions.ts";
import { BlockPlaces, type PlaceRect } from "./blockPlaces.ts";
import { withFold } from "./blockFolds.ts";
import type { ArrangeSource, StackedRef } from "./blocks/arrange.ts";
import { boxField, readBoxes, type StoredBox } from "./blockBoxes.ts";
import { BLOCK_FIELDS, type BlockField, BoardError, type Connector } from "./boardTypes.ts";
import { boxesMeet, withTable } from "./boardChecks.ts";
import {
  checkAnchor,
  checkFreeAnchor,
  checkId,
  checkLength,
  readConnector,
} from "./boardConnectors.ts";
import { storedStyleOf } from "./boardStyles.ts";
import { withFormat } from "./boardTextChecks.ts";
import { BoardText } from "./boardText.ts";

/**
 * One board, read and edited through its CRDT document.
 */
export class Board extends BoardText {
  /**
   * A new, empty board at the current schema, in a new document or an empty one given.
   */
  static create(document: CrdtDocument = CrdtDocument.create()): Board {
    const meta = loroOf(document).getMap("meta");
    meta.set("kind", "board");
    meta.set("schema", BOARD_SCHEMA);
    document.commit("board.created");
    return new Board(document);
  }

  /**
   * A board over an existing document. Its schema must be one this build reads.
   */
  static open(document: CrdtDocument): Board {
    readSchema(document);
    return new Board(document);
  }

  /**
   * Moves one end of a connector to block `target`, attached at `anchor` (ADR-0083), or frees it
   * at a point on the board (ADR-0089), where its anchor is `auto`. The block may be the one at
   * the other end: the board holds such a connector, and the gestures never make one. The end
   * and its anchor are written together, so two replicas moving the same end at once settle on
   * one writer's end and anchor, never one's end with the other's anchor.
   */
  reconnect(
    id: string,
    end: ConnectorEnd,
    target: ConnectorTarget,
    anchor: ConnectorAnchor = AUTO_ANCHOR,
  ): void {
    const connector = this.connectorMap(id);
    if (end !== "from" && end !== "to") {
      throw new BoardError("bad_connector", "end: must be from or to");
    }
    const checkedTarget = this.checkTarget(target, end);
    const checked = checkAnchor(anchor, "anchor");
    checkFreeAnchor(checkedTarget, checked, "anchor");
    const other = readTarget(connector.get(end === "from" ? "to" : "from"));
    if (other !== undefined) checkLength(checkedTarget, other);
    const field = end === "from" ? "fromAnchor" : "toAnchor";
    this.links = null;
    connector.set(end, storedTarget(checkedTarget));
    connector.set(field, storedAnchor(checked));
    this.places?.touch("connector", id);
  }

  /**
   * One end given from outside: a block of the board, or a free end's point within the board.
   * Refuses a missing block with `missing` and anything else with `bad_connector`, naming the
   * end.
   */
  protected override checkTarget(target: unknown, what: string): ConnectorTarget {
    if (typeof target === "string") {
      this.internalBlock(target);
      return target;
    }
    const checked = check(FREE_END, target);
    if (!checked.ok) {
      throw new BoardError(
        "bad_connector",
        `${what}: an end is a block's id or a point { x, y } within ${MAX_COORDINATE} of the origin`,
      );
    }
    return checked.value;
  }

  /**
   * Removes a connector.
   */
  removeConnector(id: string): void {
    checkId(id, "connector");
    if (this.internalConnectors.get(id) === undefined) {
      throw new BoardError("missing", `no connector ${id}`);
    }
    this.internalComments.keepPinsOf(id);
    this.links = null;
    this.internalConnectors.delete(id);
    this.places?.touch("connector", id);
  }

  /**
   * The frame a block names as its parent, read from that block alone (no settling of
   * loops or missing frames, which `blocks()` does). Null for no parent or no such block.
   * Cheap, for the lock table's ancestor checks.
   */
  override parentOf(id: string): string | null {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return null;
    const parent: unknown = this.handles.map(id)?.get("parent");
    return typeof parent === "string" && ITEM_ID.test(parent) ? parent : null;
  }

  /**
   * Where a block's top left corner is, read from its two fields alone; undefined for no such
   * block or one whose place is not two numbers. Cheap, for the lock rule's frame moves.
   */
  placeOf(id: string): { readonly x: number; readonly y: number } | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const value = this.handles.map(id);
    if (value === null) return undefined;
    const place = this.boxes.of(id).place;
    if (place !== null) return place;
    const x = value.get("x");
    const y = value.get("y");
    return typeof x === "number" && typeof y === "number" ? { x, y } : undefined;
  }

  /**
   * One of a block's own fields as stored, read from that field alone, never the whole block:
   * a number, a string or a boolean, null when the field is unset or holds anything else, and
   * undefined for no such block. Cheap, for checking that a field still reads what an undo
   * expects (#475). A parent is read as stored, without settling missing frames or loops.
   */
  fieldOf(id: string, field: BlockField): string | number | boolean | null | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const value = this.handles.map(id);
    if (value === null || !BLOCK_FIELDS.includes(field)) return undefined;
    // A card is folded as the newest fold record naming it says, else as its own flag, which the
    // handles keep between commands (ADR-0344).
    if (field === "collapsed") {
      const folded = this.foldState(id);
      if (folded !== undefined) return folded.collapsed;
    }
    const stored: unknown = field === "collapsed"
      ? this.handles.stored(id, field)
      : boxField(this.boxes.of(id), field) ?? value.get(field);
    return typeof stored === "string" || typeof stored === "number" ||
        typeof stored === "boolean"
      ? stored
      : null;
  }

  /**
   * True when the board holds a block with this id.
   */
  override hasBlock(id: string): boolean {
    return typeof id === "string" && ITEM_ID.test(id) && this.handles.map(id) !== null;
  }

  /**
   * True when the board holds a connector with this id.
   */
  override hasConnector(id: string): boolean {
    return typeof id === "string" && ITEM_ID.test(id) &&
      this.internalConnectors.get(id) !== undefined;
  }

  /**
   * The length of a block's text, or -1 when there is no such block.
   */
  textLength(id: string): number {
    const value = this.hasBlock(id) ? this.internalBlocks.get(id) : undefined;
    if (!(value instanceof LoroMap)) return -1;
    const body = value.get("text");
    return body instanceof LoroText ? body.length : -1;
  }

  /**
   * A block's kind, title and text, read from those three fields alone, never the whole block:
   * what a walk over every block for words (a replace, #1252) needs, at a tenth of the cost of
   * `block(id)`. Undefined for no such block, or one of a kind this build does not know.
   */
  wordsOf(
    id: string,
  ): { readonly kind: BlockKind; readonly title: string; readonly text: string } | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const map = this.handles.map(id);
    const kind = this.kindOf(id);
    if (map === null || kind === undefined) return undefined;
    const title: unknown = map.get("title");
    const body: unknown = map.get("text");
    return {
      kind,
      title: typeof title === "string" ? title : "",
      text: body instanceof LoroText ? body.toString() : typeof body === "string" ? body : "",
    };
  }

  /**
   * The kind of a block, or undefined.
   */
  override kindOf(id: string): BlockKind | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const kind = this.handles.kind(id);
    return isBlockKind(kind) ? kind : undefined;
  }

  /**
   * The ids of the blocks whose parent is `id`, read without settling.
   */
  childrenOf(id: string): string[] {
    const links = this.linksNow();
    if (links !== null) return [...links.childrenOf(id)];
    const out: string[] = [];
    for (const [key, value] of this.internalBlocks.entries()) {
      if (value instanceof LoroMap && value.get("parent") === id && ITEM_ID.test(key)) {
        out.push(key);
      }
    }
    return out;
  }

  /**
   * The blocks `ids` contain at any depth, parents before their children, read in one pass over
   * the board's parent fields: what a frame's copy takes with it. The blocks named are not in it.
   */
  descendantsOf(ids: Iterable<string>): string[] {
    const children = new Map<string, string[]>();
    for (const [key, value] of this.internalBlocks.entries()) {
      if (!(value instanceof LoroMap) || !ITEM_ID.test(key)) continue;
      const parent = value.get("parent");
      if (typeof parent !== "string") continue;
      const listed = children.get(parent);
      if (listed === undefined) children.set(parent, [key]);
      else listed.push(key);
    }
    // Breadth first, so a frame comes before what it holds; a loop is walked once.
    const seen = new Set(ids);
    const found: string[] = [];
    const queue = [...seen];
    for (let at = 0; at < queue.length; at++) {
      for (const child of children.get(queue[at] ?? "") ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        found.push(child);
        queue.push(child);
      }
    }
    return found;
  }

  /**
   * The spatial index of the board's blocks, made the first time a place is asked about.
   */
  protected override get placeIndex(): BlockPlaces {
    this.places ??= new BlockPlaces(
      loroOf(this.document),
      this.internalBlocks,
      this.internalConnectors,
    );
    return this.places;
  }

  /**
   * The board as an arrange reads it (#187): each band of the stacking order sorted from the
   * bottom, where each item sits, each item's rectangle, and the items overlapping some
   * rectangles, found through the spatial index.
   */
  stackSource(): ArrangeSource {
    const index = this.placeIndex;
    return {
      band: (band) => index.order.band(band),
      locate: (item, id) => index.order.locate(item, id),
      rectOf: (item, id) => index.rectOf(item, id),
      overlapping: (rects) => this.overlappingItems(rects),
    };
  }

  /**
   * The blocks overlapping any of `rects`, from the spatial index, and the connectors whose
   * rectangle meets one, read from every connector once.
   */
  protected overlappingItems(rects: readonly PlaceRect[]): StackedRef[] {
    const index = this.placeIndex;
    const found = new Map<string, StackedRef>();
    for (const rect of rects) {
      for (const id of index.overlapping(rect)) found.set(`block:${id}`, { item: "block", id });
    }
    for (const id of index.connectorIds()) {
      const line = index.rectOf("connector", id);
      if (line !== undefined && rects.some((rect) => boxesMeet(rect, line))) {
        found.set(`connector:${id}`, { item: "connector", id });
      }
    }
    return [...found.values()];
  }

  /**
   * The ids of the blocks whose rectangle overlaps `rect`, leaving out `except`, found through
   * the board's spatial index rather than by reading every block.
   */
  blocksOverlapping(rect: PlaceRect, except: ReadonlySet<string> = new Set()): string[] {
    return this.placeIndex.overlapping(rect, except);
  }

  /**
   * The innermost frame whose rectangle holds a board point, leaving out `except`, or null: the
   * frame a block whose middle lands there joins (the capture rule of #110).
   */
  frameAt(x: number, y: number, except: ReadonlySet<string> = new Set()): string | null {
    return this.placeIndex.containerAt(x, y, except);
  }

  /**
   * One block, or undefined.
   */
  override block(id: string): Block | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const value = this.internalBlocks.get(id);
    if (!(value instanceof LoroMap)) return undefined;
    const json: unknown = value.toJSON();
    const flagged = withFormat(readBlock(id, json, this.boxes.of(id)), value, json);
    if (flagged === undefined) return undefined;
    const read = withFold(flagged, this.foldState(id));
    const block = withTable(withReactions(this.tagged(read, json), json), json);
    if (block.parent === null) return block;
    return this.keepsParent(id) ? block : { ...block, parent: null };
  }

  /**
   * The frame a block names, when that names an existing frame; otherwise null.
   */
  protected frameOf(id: string): string | null {
    const parent = this.parentOf(id);
    return parent !== null && holdsBlocks(this.kindOf(parent)) ? parent : null;
  }

  /**
   * Whether a block keeps the parent it names, settled the way `blocks()` settles it but
   * from the block's own chain of frames, so reading one block never reads the whole board.
   * A parent is dropped when it is missing or not a frame, or when the block sits on a loop
   * of frames and has the smallest id on it.
   */
  protected keepsParent(id: string): boolean {
    let at = this.frameOf(id);
    if (at === null) return false;
    const loop = [id];
    const seen = new Set<string>([id]);
    // Walk up the chain of frames. Coming back to `id` means it sits on a loop; reaching the
    // top, or a loop it is not part of, means its parent stands.
    while (at !== null && !seen.has(at)) {
      loop.push(at);
      seen.add(at);
      at = this.frameOf(at);
    }
    if (at !== id) return true;
    return loop.some((member) => member < id);
  }

  /**
   * One connector, or undefined. Like `connectors()`, a connector whose ends are gone reads
   * as none.
   */
  override connector(id: string): Connector | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    return readConnector(id, this.internalConnectors.get(id), this.internalBlocks);
  }

  /**
   * The block at each end a connector stores, or null for an end on a free point or one that
   * names nothing a connector can end on; undefined for no stored connector. Read even when an
   * end's block is gone, when `connector(id)` reads none, so the relationship index (ADR-0320)
   * knows which blocks a hidden connector waits for.
   */
  connectorEnds(
    id: string,
  ): { readonly from: string | null; readonly to: string | null } | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const value: unknown = this.internalConnectors.get(id);
    if (!(value instanceof LoroMap)) return undefined;
    const end = (key: string): string | null => {
      const target = readTarget(value.get(key));
      return typeof target === "string" && ITEM_ID.test(target) ? target : null;
    };
    return { from: end("from"), to: end("to") };
  }

  /**
   * The id of every connector the board stores, whether or not it reads as one, in the order
   * `connectors()` reads them.
   */
  connectorIds(): string[] {
    const ids: string[] = [];
    for (const id of this.internalConnectors.keys()) {
      if (ITEM_ID.test(id) && this.internalConnectors.get(id) instanceof LoroMap) ids.push(id);
    }
    return ids;
  }

  /**
   * The id of every block the board stores, in the order `blocks()` reads them, without reading
   * any block: a caller that reads a large board a part at a time (the search worker, ADR-0156)
   * takes the ids here and each block with `block(id)`. An id whose block does not read as one
   * (`block(id)` is undefined) is still listed, since only reading it can tell.
   */
  blockIds(): string[] {
    const ids: string[] = [];
    for (const id of this.internalBlocks.keys()) {
      if (ITEM_ID.test(id) && this.internalBlocks.get(id) instanceof LoroMap) ids.push(id);
    }
    return ids;
  }

  /**
   * Every block by id. A Map, so ids such as `__proto__` stay ordinary keys. A parent that is
   * gone, is not a frame, or closes a loop (two replicas can each put one frame in the other)
   * reads as no parent; a loop is broken at its smallest id, so every replica reads the same.
   */
  blocks(): Map<string, Block> {
    const out = new Map<string, Block>();
    // Read block by block rather than the whole map as one object: a block id such as
    // `__proto__` must never become a property name on a plain object.
    const blocks = this.internalBlocks;
    // The board's tags are read once, for the first block that carries any.
    let tags: Tag[] | undefined;
    // The fold records are checked against the document once, not for each block.
    if (this.indexing === 0) this.syncKept();
    // Every box is read once, as `boxes`' shallow value (ADR-0414 §1).
    const boxes = readBoxes(loroOf(this.document));
    for (const id of blocks.keys()) {
      // Reading 10,000 blocks takes seconds on a busy machine: a board worker says it is
      // working meanwhile, so its supervisor does not take it for silent (#1436).
      pulse();
      if (!ITEM_ID.test(id)) continue;
      const value = blocks.get(id);
      if (!(value instanceof LoroMap)) continue;
      const json: unknown = value.toJSON();
      const flagged = withFormat(readBlock(id, json, boxes.get(id)), value, json);
      if (flagged === undefined) continue;
      const block = withFold(flagged, this.folds.stateOf(id));
      if (storedTagsOf(json).length === 0) {
        out.set(id, withTable(withReactions(block, json), json));
        continue;
      }
      tags ??= this.tags();
      out.set(id, withTable(withReactions(this.tagged(block, json, tags), json), json));
    }
    return settleParents(out);
  }

  /**
   * Every connector by id; a connector whose ends are gone is left out.
   */
  connectors(): Map<string, Connector> {
    const out = new Map<string, Connector>();
    for (const [id, value] of this.internalConnectors.entries()) {
      if (!ITEM_ID.test(id)) continue;
      const connector = readConnector(id, value, this.internalBlocks);
      if (connector !== undefined) out.set(id, connector);
    }
    return out;
  }

  /**
   * The connectors that go with a set of blocks, as `connectors()` reads them and in its order:
   * each attaches to at least one block, and every block it attaches to is in `ids`. What a copy
   * of the blocks takes with it; the spatial index names them, so only they are read (#192).
   */
  connectorsAmong(ids: ReadonlySet<string>): Connector[] {
    const among = this.placeIndex.connectorsAmong(ids);
    const out: Connector[] = [];
    if (among.size === 0) return out;
    for (const id of this.internalConnectors.keys()) {
      if (!among.has(id) || !ITEM_ID.test(id)) continue;
      const connector = readConnector(id, this.internalConnectors.get(id), this.internalBlocks);
      if (connector !== undefined) out.push(connector);
    }
    return out;
  }

  /**
   * The connectors with an end on block `id`, as `connectors()` reads them, in the order the
   * board lists them: what a removal of the block takes with it. Inside `indexed` only those
   * connectors are read; at most `limit` and one more are read (all when left out).
   */
  connectorsTouching(id: string, limit = Number.POSITIVE_INFINITY): Connector[] {
    const links = this.linksNow();
    const out: Connector[] = [];
    for (const key of links?.touching(id) ?? this.internalConnectors.keys()) {
      if (!ITEM_ID.test(key)) continue;
      const connector = readConnector(key, this.internalConnectors.get(key), this.internalBlocks);
      if (connector === undefined || (connector.from !== id && connector.to !== id)) continue;
      out.push(connector);
      if (out.length > limit) break;
    }
    return out;
  }

  /**
   * How many blocks the board stores, a block of a kind this build does not read included.
   */
  get blockCount(): number {
    return this.internalBlocks.size;
  }

  /**
   * Commits the pending edits as one change. The spatial index, when there is one, is told the
   * change is the board's own, every item of which it was told about as it was written.
   */
  commit(message?: string): void {
    this.flushFolds();
    // Committing adds no operation, but it gives the document the version the watch could not note
    // while the edits were pending, so an import before the next command is read as a diff.
    const caughtUp = this.watch.matches();
    const commit = () => this.document.commit(message);
    if (this.places === null) commit();
    else this.places.commitOwn(commit);
    if (caughtUp) this.watch.note();
  }
}

/**
 * The fields of a stored block, read leniently: the kind must be one this build knows, and any
 * other field a hostile or older document got wrong reads as its default rather than losing the
 * block. Only the block's own fields are read, never anything inherited.
 */
const STORED_BLOCK = fieldsOf({
  kind: oneOf(BLOCK_KINDS),
  x: withFallback(number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE }), 0),
  y: withFallback(number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE }), 0),
  w: withFallback(number({ min: 1, max: Number.MAX_VALUE }), 1),
  h: withFallback(number({ min: 1, max: Number.MAX_VALUE }), 1),
  title: withFallback(text({ max: Number.MAX_SAFE_INTEGER }), ""),
  text: withFallback(text({ max: Number.MAX_SAFE_INTEGER }), ""),
  parent: withFallback(nullable(text({ max: 64, pattern: ITEM_ID })), null),
  collapsed: withFallback(boolean(), false),
  z: withFallback(text({ max: 64, pattern: STACK_KEY_PATTERN }), ""),
  locked: withFallback(boolean(), false),
  lockedBy: withFallback(nullable(LOCK_OWNER), null),
  target: withFallback(nullable(text({ max: 26, pattern: BOARD_ID_PATTERN })), null),
  preset: withFallback(text({ max: Number.MAX_SAFE_INTEGER }), ""),
  contentHidden: withFallback(boolean(), false),
  clip: withFallback(boolean(), false),
  rotation: withFallback(number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE }), 0),
  flipX: withFallback(boolean(), false),
  flipY: withFallback(boolean(), false),
  points: withFallback(nullable(STROKE_POINTS), null),
  image: withFallback(nullable(IMAGE_ASSET), null),
  href: withFallback(nullable(text({ max: MAX_HREF })), null),
  layer: withFallback(nullable(text({ max: 64, pattern: ITEM_ID })), null),
  folded: withFallback(boolean(), false),
  frameOrder: withFallback(nullable(text({ max: 64, pattern: STACK_KEY_PATTERN })), null),
  author: withFallback(nullable(BLOCK_AUTHOR), null),
  created: withFallback(nullable(BLOCK_STAMP), null),
  edited: withFallback(nullable(BLOCK_STAMP), null),
  votes: withFallback(nullable(BLOCK_VOTES), null),
});

/**
 * Reads one block from its plain value, tolerating fields a hostile or older document got wrong.
 * For this package only (boardHistory.ts reads blocks the same way); not exported by module.ts.
 * A link is read only when it is still one a block may hold (#226); anything else reads as none.
 */
export function readBlock(id: string, value: unknown, box?: StoredBox): Block | undefined {
  const read = check(STORED_BLOCK, value);
  if (!read.ok) return undefined;
  const definition = blockDefinition(read.value.kind);
  if (definition === undefined) return undefined;
  const {
    target,
    lockedBy,
    preset,
    contentHidden,
    clip,
    rotation,
    flipX,
    flipY,
    points,
    image,
    href,
    layer,
    folded,
    frameOrder,
    author,
    created,
    edited,
    votes,
    ...fields
  } = read.value;
  // The style is read field by field through the kind, so one bad field costs only itself. A
  // target is read only for a kind that links to a board, and a malformed one reads as none. Who
  // locked a block is read only while it is locked: an unlocked block names nobody.
  const linked = target !== null && definition.fields.target ? { target } : {};
  // A frame's options and its place in the order of frames are read only for a kind that frames;
  // a preset this build does not list reads as custom and stays stored as it is (ADR-0090).
  const framing = definition.fields.framing === true
    ? framingOf(preset, contentHidden, clip, frameOrder)
    : {};
  const drawn = drawnOf(definition.fields, points, image);
  return {
    id,
    ...fields,
    ...withinLimits(boxed(fields, box)),
    // A kind that does not fold reads open, whatever an older board or agent stored (#1506).
    collapsed: fields.collapsed && definition.fields.collapsible,
    lockedBy: fields.locked ? lockedBy : null,
    style: readStyle(definition, storedStyleOf(value)),
    ...linked,
    ...framing,
    ...rotationOf(definition, rotation),
    ...flipsOf(definition, flipX, flipY),
    ...drawn,
    ...(href !== null && readHref(href) === href ? { href } : {}),
    // The layer it names, as stored (ADR-0134); left out for none and for Default.
    ...(layer === null || layer === DEFAULT_LAYER_ID ? {} : { layer }),
    // Folded only when stored true (#550); anything else reads as shown.
    ...(folded ? { folded: true } : {}),
    // An author is read only for a kind that records one (#206); a malformed one reads as none.
    ...(definition.fields.author === true && author !== null ? { author } : {}),
    ...readContentPointer(read.value.kind, ownField(value, CONTENT_KEY)),
    ...stampsOf(created, edited, votes),
  };
}
