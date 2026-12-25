/**
 * @module
 *
 * The board's opening, folds, reading ahead, blocks, parents, targets and frame options.
 */
import { LoroMap, LoroText } from "loro-crdt";
import { type CrdtMark } from "./crdt.ts";
import {
  BLOCK_STAMP,
  type BlockAuthor,
  type BlockKind,
  type CommentThread,
  DEFAULT_LAYER_ID,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import type { BlockInput } from "./blocks/block.ts";
import { tagKey } from "./boardTags.ts";
import { LAYER_KEY } from "./boardLayers.ts";
import {
  blockDefinition,
  holdsBlocks,
  isBlockKind,
  isGroupKind,
  kindNouns,
} from "./blocks/registry.ts";
import { MAX_GROUP_DEPTH } from "./blocks/group.ts";
import { CONTENT_KEY } from "./blocks/contentPointer.ts";
import { SchemaError } from "./schema.ts";
import { ITEM_ID, MAX_COORDINATE, MAX_FRAME_DEPTH, MAX_SIZE, MAX_TITLE } from "./limits.ts";
import { type PlaceRect } from "./blockPlaces.ts";
import { BoardLinks } from "./boardLinks.ts";
import { MAX_KEPT_HANDLES } from "./blockHandles.ts";
import { type FoldState } from "./blockFolds.ts";
import { writeTable } from "./tableStore.ts";
import { bandOf, type StackBand } from "./blocks/stackOrder.ts";
import { noteMarked, replaceMarks, writeLines } from "./richText.ts";
import {
  BoardError,
  type FrameOptions,
  MAX_UNSYNCED_MESSAGES,
  type ReadAheadPass,
} from "./boardTypes.ts";
import {
  checkBlockTags,
  checkContent,
  checkFlag,
  checkFrameOptions,
  checkHref,
  checkImage,
  checkLayerId,
  checkNewHref,
  checkNewTable,
  checkOrientation,
  checkPlacing,
  checkPoints,
  checkTarget,
  checkTargetKind,
  checkZ,
  writeFrameOptions,
  writeOrientation,
  writePlacing,
} from "./boardChecks.ts";
import { checkId, checkNumber } from "./boardConnectors.ts";
import { checkBlockStyle, writeStyle } from "./boardStyles.ts";
import { checkBodyText, checkFormat, checkText, hasFormat, tooDeep } from "./boardTextChecks.ts";
import { BoardState } from "./boardState.ts";
import { Board } from "./board.ts";

/**
 * The board's opening, folds, reading ahead, blocks, parents, targets and frame options.
 */
export abstract class BoardLoading extends BoardState {
  abstract comments(): CommentThread[];
  abstract hasBlock(id: string): boolean;
  protected abstract keyAboveTop(band: StackBand): string;

  /**
   * The comment messages this board holds that a replica at `seen` (a version, as `version()` of
   * its document returns it) does not: each as `<thread id>/<message id>`, at most
   * MAX_UNSYNCED_MESSAGES. A replica that has none of the board's schema yet holds none. Null when
   * the history at `seen` cannot be read (#943, ADR-0229).
   */
  unsyncedMessages(seen: Uint8Array): string[] | null {
    const past = this.document.at(seen);
    if (past === null) return null;
    const known = new Set<string>();
    try {
      for (const thread of Board.open(past).comments()) {
        for (const message of thread.messages) known.add(`${thread.id}/${message.id}`);
      }
    } catch (error) {
      // A version from before the board had its schema holds no comments; anything else is a
      // fault and goes on.
      if (!(error instanceof SchemaError)) throw error;
    }
    const unsynced: string[] = [];
    for (const thread of this.comments()) {
      for (const message of thread.messages) {
        const key = `${thread.id}/${message.id}`;
        if (!known.has(key) && unsynced.length < MAX_UNSYNCED_MESSAGES) unsynced.push(key);
      }
    }
    return unsynced;
  }

  /**
   * Runs `run` with the board keeping which blocks each frame holds and which connectors touch
   * each block, read once on first use, so a command removing 2,000 blocks reads the board once
   * rather than once per block (ADR-0093). Only for synchronous work in which nothing but this
   * board's own edits changes the document: the links are dropped when the outermost run ends,
   * and by any edit of a parent or a connector other than a removal, which keeps them true.
   */
  indexed<T>(run: () => T): T {
    if (this.indexing === 0) this.syncKept();
    this.indexing++;
    this.handles.keep();
    let finished = false;
    try {
      // The comment pins are kept too, so removing many blocks reads the threads once (#1324).
      const result = this.internalComments.hold(run);
      // The folds the run made are written as records before it ends (ADR-0344).
      this.flushFolds();
      finished = true;
      return result;
    } finally {
      // A run that failed leaves its folds unwritten; the caller reverts the rest.
      if (!finished) this.folds.discard();
      this.indexing--;
      if (this.indexing === 0) {
        this.links = null;
        // The handles stay for the next command, which uses them if only the board has written
        // the document since (ADR-0344).
        this.handles.release();
        this.watch.note();
      }
    }
  }

  /**
   * Checks that what the board kept (block handles, fold records) is still true of the document:
   * the document holds exactly the operations the board left it with. If something else wrote it,
   * an import from another replica or a revert, the handles of the blocks the change names are
   * dropped and read again, the fold records too when it touched them, and everything when the
   * change cannot be read as a diff (ADR-0348).
   */
  protected syncKept(): void {
    const changes = this.watch.changes();
    if (changes === "none") return;
    if (changes === "unknown") {
      this.handles.drop();
      this.folds.reset();
      this.internalReadAhead = null;
    } else {
      for (const id of changes.blocks) this.handles.forget(id);
      if (changes.folds) this.folds.reset();
    }
    this.watch.note();
  }

  /**
   * How many blocks the board holds read between commands (their map, kind, lock and fold flag),
   * for tests and diagnostics.
   */
  get keptHandles(): number {
    return this.handles.size;
  }

  /**
   * Whether `readAhead` has blocks left to read: before its first pass and after the handles were
   * dropped, until a pass has read every block.
   */
  get readsAhead(): boolean {
    return this.internalReadAhead !== "finished";
  }

  /**
   * Frees what the board holds of the CRDT now, once it is closed (#1533): every block map it
   * kept and its document. Meant for a board nothing reads again; a read after this is refused as
   * a `DisposedError`, never handed a freed map. A large set of boards is freed one board to a
   * task (`freeInTurn`), so no thread stalls.
   */
  free(): void {
    this.internalReadAhead = null;
    if (this.document.freed) return;
    this.handles.free();
    this.places = this.places?.free() ?? null;
    this.links = null;
    this.boxes.free();
    this.internalBlocks.free();
    this.internalConnectors.free();
    this.document.free();
  }

  /**
   * Reads blocks ahead of the command that will need them, for at most about `budgetMs`
   * milliseconds, so the first command over many cards after the board opens, or after the handles
   * were dropped, finds each card's map, kind, lock and fold flag read and does not read them
   * itself (#1520, ADR-0348). Meant for idle time, in short slices: it resumes where it stopped,
   * checks first that the handles held still match the document, and does nothing while a command
   * runs. Answers true while there are blocks left to read.
   */
  readAhead(budgetMs: number): boolean {
    if (this.indexing > 0) return this.readsAhead;
    this.syncKept();
    const pass = this.internalReadAhead;
    if (pass === "finished") return false;
    // Three reads of the CRDT cannot be split and each take about 10 ms on a document just opened:
    // the list of block ids, the check for the fold records and the first lookup of where a
    // container sits. Each gets a slice of its own.
    if (pass === null) {
      this.internalReadAhead = {
        ids: [...this.internalBlocks.keys()],
        at: 0,
        foldsRead: false,
        placed: false,
      };
      return true;
    }
    if (!pass.foldsRead) {
      pass.foldsRead = true;
      this.folds.records();
      return true;
    }
    if (!pass.placed) {
      pass.placed = true;
      const first = pass.ids[0];
      const map = first === undefined ? undefined : this.internalBlocks.get(first);
      if (map instanceof LoroMap) {
        this.watch.prepare(map.id);
        map.free();
        return true;
      }
    }
    return this.readBlocksAhead(pass, budgetMs);
  }

  /**
   * Reads the blocks of `pass` from where it stopped until `budgetMs` milliseconds are used, and
   * answers whether there are blocks left.
   */
  protected readBlocksAhead(pass: ReadAheadPass, budgetMs: number): boolean {
    const deadline = performance.now() + budgetMs;
    while (pass.at < pass.ids.length && this.handles.size < MAX_KEPT_HANDLES) {
      const id = pass.ids[pass.at++];
      if (id !== undefined && ITEM_ID.test(id)) this.handles.readAhead(id);
      // The clock is read once for each few blocks: reading it costs about as much as a block.
      if ((pass.at & 31) === 0 && performance.now() >= deadline) break;
    }
    const more = pass.at < pass.ids.length && this.handles.size < MAX_KEPT_HANDLES;
    if (!more) this.internalReadAhead = "finished";
    return more;
  }

  /**
   * Names the writer and the time the folds of the command now being applied are stamped with: the
   * records they become carry it, and a card they fold reads it as its last change. Called by the
   * collaboration server once per command, never from an edit, so no client names a stamp. Refused
   * with `bad_text` for a writer that is not a person or an agent with a name, or a time that is
   * not a whole number of milliseconds.
   */
  noteFoldWriter(by: BlockAuthor, at: number): void {
    const checked = check(BLOCK_STAMP, { kind: by.kind, name: by.name, at }, "stamp");
    if (!checked.ok) {
      throw new BoardError("bad_text", `${checked.problem.path} ${checked.problem.message}`);
    }
    this.foldStamp = checked.value;
  }

  /**
   * Writes the folds waiting as fold records into the document. When the board knew the document
   * was as it kept it before, it still does after: the records are the board's own.
   */
  protected flushFolds(): void {
    if (!this.folds.hasPending) return;
    const caughtUp = this.watch.matches();
    this.folds.flush(this.foldStamp, (id) => this.hasBlock(id));
    this.foldStamp = null;
    if (caughtUp) this.watch.note();
  }

  /**
   * What the folds say of card `id`, undefined when no fold names it. Outside a command the
   * records are checked against the document first; inside one, `indexed` has.
   */
  protected foldState(id: string): FoldState | undefined {
    if (this.indexing === 0) this.syncKept();
    return this.folds.stateOf(id);
  }

  /**
   * The cards each fold record names, by the record's key. A change that folds or opens a card made
   * before it writes one of these and nothing in the card, so what it touched is read here.
   */
  foldedCards(): ReadonlyMap<string, ReadonlySet<string>> {
    this.syncKept();
    return new Map(this.folds.records().map((record) => [record.key, record.ids]));
  }

  /**
   * Undoes every edit since `mark` as a new change (`CrdtDocument.revertTo`), forgetting the
   * links an `indexed` run keeps, which the edits undone may have changed.
   */
  revertTo(mark: CrdtMark, message?: string): void {
    this.document.revertTo(mark, message);
    this.links = null;
    this.internalComments.forget();
    // The folds the revert took back, and the folds not yet written, are read again.
    this.folds.discard();
    this.folds.reset();
    this.foldStamp = null;
    // A revert may bring blocks back under new maps; the handles are read again from here, and
    // the spatial index reads the board again, having perhaps read edits the revert took back.
    this.handles.drop();
    this.places?.reverted();
    this.watch.forget();
    this.internalReadAhead = null;
    if (this.indexing > 0) this.handles.keep();
    this.tagCache = null;
    this.layerCache = null;
  }

  /**
   * The links, read now if they are not kept yet; null outside `indexed`.
   */
  protected linksNow(): BoardLinks | null {
    if (this.indexing === 0) return null;
    this.links ??= BoardLinks.read(this.internalBlocks, this.internalConnectors);
    return this.links;
  }

  /**
   * A block's map, for a move, a lock, a key, a frame, a removal or a line's end, which write only
   * their own fields: a later version's block (#1570) is found here and moved whole, every other
   * field kept as written. Every other edit reads such a block as missing (`#blockOfKind`).
   */
  protected internalBlock(id: string): LoroMap {
    checkId(id, "block");
    const block = this.handles.map(id);
    if (block === null || typeof this.handles.kind(id) !== "string") {
      throw new BoardError("missing", `no block ${id}`);
    }
    return block;
  }

  /**
   * A block's map and its kind, to edit, read with one lookup of each; missing as `#block`.
   */
  protected blockOfKind(id: string): { readonly block: LoroMap; readonly kind: BlockKind } {
    checkId(id, "block");
    const block = this.handles.map(id);
    const kind: unknown = this.handles.kind(id);
    if (block === null || !isBlockKind(kind)) {
      throw new BoardError("missing", `no block ${id}`);
    }
    return { block, kind };
  }

  /**
   * Checks the parent a block of `kind` is given: a frame, or a group a frame never joins
   * (ADR-0126); never the block itself or one it holds; and nested no deeper than the limits.
   */
  protected checkParent(parent: unknown, self: string | null, kind: unknown): string | null {
    if (parent === undefined || parent === null) return null;
    const id = checkId(parent, "parent");
    if (id === self) throw new BoardError("bad_parent", "a block cannot contain itself");
    const holder: unknown = this.internalBlock(id).get("kind");
    if (!holdsBlocks(holder)) {
      throw new BoardError("bad_parent", `${id} is not a frame or a group, so it holds no blocks`);
    }
    if (isGroupKind(holder) && blockDefinition(kind)?.canContain === true) {
      throw new BoardError("bad_parent", "a frame cannot be a member of a group");
    }
    // A frame cannot end up inside one of its own descendants, nor frames nest past the limit:
    // the frames above the new parent and the parent itself, and what the block holds below it.
    let at: string | null = id;
    let above = 0;
    let groups = isGroupKind(kind) ? 1 : 0;
    for (; at !== null; above++) {
      if (at === self) {
        throw new BoardError("bad_parent", "frames cannot contain each other in a loop");
      }
      if (above >= MAX_FRAME_DEPTH) throw tooDeep();
      const parent: unknown = this.handles.map(at)?.get("parent") ?? null;
      if (isGroupKind(this.handles.kind(at))) groups++;
      at = typeof parent === "string" ? parent : null;
    }
    const below = self === null ? 0 : this.depthBelow(self);
    if (above + below > MAX_FRAME_DEPTH) throw tooDeep();
    // Every level below a group is a group or a member, so it counts against the group limit.
    if (groups + (isGroupKind(kind) ? Math.max(0, below - 1) : 0) > MAX_GROUP_DEPTH) {
      throw new BoardError("bad_parent", `groups can be nested at most ${MAX_GROUP_DEPTH} deep`);
    }
    return id;
  }

  /**
   * How many levels of frames block `id` holds below it: 0 for a block holding nothing, 1 for a
   * frame holding cards, and so on, read in one pass over the board's parents only for a kind
   * that holds blocks. Stops counting past MAX_FRAME_DEPTH, and a loop is walked once.
   */
  protected depthBelow(id: string): number {
    if (!holdsBlocks(this.handles.kind(id))) return 0;
    // What each frame holds, then one level down at a time until nothing is left.
    const children = new Map<string, string[]>();
    for (const [key, value] of this.internalBlocks.entries()) {
      const parent: unknown = value instanceof LoroMap ? value.get("parent") : undefined;
      if (typeof parent !== "string") continue;
      const listed = children.get(parent);
      if (listed === undefined) children.set(parent, [key]);
      else listed.push(key);
    }
    const seen = new Set([id]);
    let level = [id];
    let depth = 0;
    while (depth <= MAX_FRAME_DEPTH) {
      const next = level.flatMap((frame) => children.get(frame) ?? []).filter((child) => {
        if (seen.has(child)) return false;
        seen.add(child);
        return true;
      });
      if (next.length === 0) break;
      depth++;
      level = next;
    }
    return depth;
  }

  /**
   * Adds a block, checking every field before writing any, so a refused block leaves nothing
   * behind.
   */
  addBlock(input: BlockInput): void {
    const id = checkId(input.id, "block");
    if (this.internalBlocks.get(id) !== undefined) {
      throw new BoardError("exists", `block ${id} exists`);
    }
    if (!isBlockKind(input.kind)) {
      throw new BoardError("bad_kind", `a block is ${kindNouns()}`);
    }
    // Check every field before writing any, so a refused block leaves nothing behind.
    const x = checkNumber(input.x, "x", -MAX_COORDINATE, MAX_COORDINATE);
    const y = checkNumber(input.y, "y", -MAX_COORDINATE, MAX_COORDINATE);
    const w = checkNumber(input.w, "w", 1, MAX_SIZE);
    const h = checkNumber(input.h, "h", 1, MAX_SIZE);
    const title = checkText(input.title ?? "", "title", MAX_TITLE);
    const text = checkBodyText(input.kind, input.text ?? "");
    const parent = this.checkParent(input.parent, id, input.kind);
    const collapsed = checkFlag(input.collapsed, "collapsed", true);
    const style = input.style === undefined ? null : checkBlockStyle(input.kind, input.style);
    const target = input.target === undefined ? null : checkTarget(input.kind, input.target);
    const framing = checkFrameOptions(input.kind, input);
    const orientation = checkOrientation(input);
    const points = checkPoints(input.kind, input.points);
    const image = checkImage(input.kind, input.image);
    const content = checkContent(input.kind, input.content);
    const table = checkNewTable(input.kind, input.table);
    const format = checkFormat(input.kind, text, input, true);
    const href = checkNewHref(input.kind, input.href);
    const tags = checkBlockTags(input.kind, input.tags);
    const layer = input.layer === undefined ? null : checkLayerId(input.layer);
    const placing = checkPlacing(input);
    const z = input.z === undefined ? this.keyAboveTop(bandOf(input.kind)) : checkZ(input.z, "z");
    this.links = null;
    this.handles.forget(id);
    const block = this.internalBlocks.setContainer(id, new LoroMap());
    block.set("kind", input.kind);
    this.boxes.setPlace(id, { x, y });
    this.boxes.setSize(id, { w, h });
    block.set("title", title);
    block.set("collapsed", collapsed);
    if (parent !== null) block.set("parent", parent);
    writeBody(block, text, format);
    if (style !== null) writeStyle(block, style);
    if (target !== null) block.set("target", target);
    writeFrameOptions(block, framing);
    writeOrientation(block, orientation);
    if (points !== null) block.set("points", [...points]);
    if (image !== null) block.set("image", image);
    if (content !== null) block.set(CONTENT_KEY, content);
    if (table !== null) writeTable(block, table);
    if (href !== null) block.set("href", href);
    for (const tag of tags) block.set(tagKey(tag), true);
    if (layer !== null && layer !== DEFAULT_LAYER_ID) block.set(LAYER_KEY, layer);
    writePlacing(block, placing);
    block.set("z", z);
    this.indexAdded(id, input.kind, { x, y, w, h }, z, collapsed);
  }

  /**
   * Tells the spatial index about a block just added, as written rather than read back before the
   * next add, and makes the block read `collapsed` whatever an older fold record says.
   */
  protected indexAdded(
    id: string,
    kind: string,
    rect: PlaceRect,
    z: string,
    collapsed: boolean,
  ): void {
    this.places?.added(id, kind, rect, z);
    this.settleFold(id, collapsed);
  }

  /**
   * Makes a block just added under `id` read `collapsed`, as its own flag says, when a fold record
   * from before still names the id: a block put back by an undo of its removal comes back as it was
   * whatever those records say (ADR-0344).
   */
  protected settleFold(id: string, collapsed: boolean): void {
    const named = this.foldState(id);
    if (named === undefined || named.collapsed === collapsed) return;
    this.folds.pend(id, collapsed);
    if (this.indexing === 0) this.flushFolds();
  }

  /**
   * Points a board link at another board by its document id, or with null takes its target away,
   * so it reads as `missing` (what an undo of a target the card never had sets). Refused with
   * `bad_block` for a block whose kind links to no board or a target that is no document id, and
   * `missing` for no such block. Two writers pointing one card at once resolve to one target on
   * every replica, as any field of a block does.
   */
  setTarget(id: string, target: string | null): void {
    const { block, kind } = this.blockOfKind(id);
    if (target === null) {
      checkTargetKind(kind);
      block.delete("target");
      return;
    }
    block.set("target", checkTarget(kind, target));
  }

  /**
   * Sets some of a frame's options (ADR-0090): its preset, whether its content is hidden and
   * whether it clips its content; a field left out stays as it is. Setting a preset does not
   * resize the frame (`board.frame.preset` sends the resize with it). Refused with `bad_block`
   * for a block whose kind takes none or a preset this build does not list, `bad_number` for a
   * flag that is not true or false, and `missing` for no such block.
   */
  setFrameOptions(id: string, options: FrameOptions): void {
    const { block, kind } = this.blockOfKind(id);
    writeFrameOptions(block, checkFrameOptions(kind, options));
  }

  /**
   * Links a block to a web page, an email address or blocks of a board (#226, ADR-0119), or with
   * null takes its link away. Any kind may link. Refused with `bad_block` for an address
   * `readHref` does not take or a link card's address taken away (ADR-0120), and `missing` for no
   * such block.
   */
  setHref(id: string, href: string | null): void {
    const { block, kind } = this.blockOfKind(id);
    if (href !== null) {
      block.set("href", checkHref(href));
      return;
    }
    const definition = blockDefinition(kind);
    if (definition?.fields.linkCard === true) {
      throw new BoardError("bad_block", `href: ${definition.noun.indefinite} keeps its address`);
    }
    block.delete("href");
  }

  /**
   * Folds away the blocks only a flow from block `id` reaches, or shows them again (#550,
   * ADR-0139): stored as `folded` true, and as no key when shown. Any kind may fold; a block no
   * flow leaves hides nothing. Refused with `bad_number` for a flag that is not true or false, and
   * `missing` for no such block.
   */
  setFolded(id: string, folded: boolean): void {
    const { block } = this.blockOfKind(id);
    if (checkFlag(folded, "folded")) block.set("folded", true);
    else block.delete("folded");
  }
}

/**
 * Writes a new block's text with its marks and lines.
 */
function writeBody(
  block: LoroMap,
  text: string,
  format: ReturnType<typeof checkFormat>,
): void {
  const body = block.setContainer("text", new LoroText());
  if (text !== "") body.insert(0, text);
  if (hasFormat(format)) noteMarked(block);
  if (format.marks !== undefined) replaceMarks(body, 0, text.length, format.marks);
  writeLines(block, body, 0, format.lines ?? []);
}
