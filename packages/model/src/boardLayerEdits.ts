/**
 * @module
 *
 * The board's layers, comments, locks, stamps, votes and connector places.
 */
import { LoroMap } from "loro-crdt";
import { hasRoot, loroOf } from "./crdt.ts";
import {
  alongLine,
  BLOCK_AUTHOR,
  BLOCK_STAMP,
  BLOCK_VOTES,
  type BlockAuthor,
  type BlockStamp,
  type CommentAuthor,
  type CommentThread,
  type ConnectorTarget,
  DEFAULT_LAYER_ID,
  LAYER,
  type Layer,
  LAYER_ID,
  layerNamed,
  LOCK_OWNER,
  type LockOwner,
  MAX_LAYERS,
  type PinPlace,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { LAYER_KEY, layerIn, LAYERS_ROOT, readLayer } from "./boardLayers.ts";
import { blockDefinition, holdsBlocks, isBlockKind } from "./blocks/registry.ts";
import { ITEM_ID } from "./limits.ts";
import { type BlockLock, BoardError, type Connector, UNLOCKED } from "./boardTypes.ts";
import { checkLayerId } from "./boardChecks.ts";
import { checkId } from "./boardConnectors.ts";
import { BoardEdits } from "./boardEdits.ts";

/**
 * The board's layers, comments, locks, stamps, votes and connector places.
 */
export abstract class BoardLayers extends BoardEdits {
  abstract connector(id: string): Connector | undefined;
  abstract parentOf(id: string): string | null;

  /**
   * The document's `layers` root map, or null when no layer was ever written and `create` is false.
   * Only a write makes it, as the tags' root (a read that made it would change the document's
   * bytes).
   */
  protected override layersRoot(create: boolean): LoroMap | null {
    const loro = loroOf(this.document);
    if (!create && !hasRoot(loro, LAYERS_ROOT)) return null;
    return loro.getMap(LAYERS_ROOT);
  }

  /**
   * One of the board's layers, or undefined; Default always.
   */
  layer(id: string): Layer | undefined {
    if (!check(LAYER_ID, id).ok) return undefined;
    return this.layers().find((layer) => layer.id === id);
  }

  /**
   * Adds a layer to the board, or sets the layer with its id as a whole (ADR-0134). Refused with
   * `bad_text` for a name that is not 1 to 100 plain characters, `bad_z` for a key that is not one,
   * `exists` for a name another layer reads as (any case or look-alike), and `bad_layer` for
   * Default hidden or locked or a new layer past MAX_LAYERS.
   */
  setLayer(layer: Layer): void {
    const read = check(LAYER, layer, "layer");
    if (!read.ok) {
      const problem = read.problem.path.startsWith("layer.z") ? "bad_z" : "bad_text";
      throw new BoardError(problem, `${read.problem.path} ${read.problem.message}`);
    }
    const { id, name, z, hidden, locked } = read.value;
    if (id === DEFAULT_LAYER_ID && (hidden || locked)) {
      throw new BoardError("bad_layer", "the Default layer is never hidden or locked");
    }
    const layers = this.layers();
    const same = layerNamed(layers, name, id);
    if (same !== undefined) throw new BoardError("exists", `a layer named ${same.name} exists`);
    if (!layers.some((one) => one.id === id) && layers.length >= MAX_LAYERS) {
      throw new BoardError("bad_layer", `a board holds at most ${MAX_LAYERS} layers`);
    }
    this.layersRoot(true)?.set(id, { name, z, hidden, locked });
    this.layerCache = null;
  }

  /**
   * Takes a layer off the board (ADR-0134): the blocks on it read as on Default, and putting the
   * layer back (an undo) puts them back on it. Refused with `missing` for no such layer and
   * `bad_layer` for Default.
   */
  removeLayer(id: string): void {
    if (id === DEFAULT_LAYER_ID) throw new BoardError("bad_layer", "the Default layer stays");
    const root = this.layersRoot(false);
    if (root === null || readLayer(id, root.get(id)) === undefined) {
      throw new BoardError("missing", `no layer ${id}`);
    }
    root.delete(id);
    this.layerCache = null;
  }

  /**
   * Puts a block on layer `layer`, or with null on Default (ADR-0134). Refused with `missing` for no
   * such block or, putting it on a layer, no such layer. The board does not move what the block
   * holds: `board.block.move_to_layer` names each of them.
   */
  setBlockLayer(id: string, layer: string | null): void {
    const { block } = this.blockOfKind(id);
    const named = layer === null ? null : checkLayerId(layer);
    if (named === null || named === DEFAULT_LAYER_ID) {
      if (block.get(LAYER_KEY) !== undefined) block.delete(LAYER_KEY);
      return;
    }
    if (this.layer(named) === undefined) throw new BoardError("missing", `no layer ${named}`);
    if (block.get(LAYER_KEY) !== named) block.set(LAYER_KEY, named);
  }

  /**
   * The layer id a block stores, whether or not the board still has that layer; null for none, and
   * undefined for no such block. What an undo of a move to another layer reads.
   */
  storedLayerOf(id: string): string | null | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const value = this.handles.map(id);
    if (value === null) return undefined;
    const layer: unknown = value.get(LAYER_KEY);
    return typeof layer === "string" && check(LAYER_ID, layer).ok ? layer : null;
  }

  /**
   * The layer a block is on (ADR-0134): the layer its outermost holder names, a block held in no
   * frame or group naming its own, and Default for one naming none or a layer the board does not
   * have. Undefined for no such block.
   */
  layerOf(id: string, layers: ReadonlyMap<string, Layer> = this.layerMap()): Layer | undefined {
    if (this.storedLayerOf(id) === undefined) return undefined;
    return layerIn(layers, this.storedLayerOf(this.outermostOf(id)));
  }

  /**
   * The board's layers by id.
   */
  protected layerMap(): ReadonlyMap<string, Layer> {
    return new Map(this.layers().map((layer) => [layer.id, layer]));
  }

  /**
   * The outermost block holding block `id`, read up its parents, or `id` itself when nothing holds
   * it. A loop of parents stops where it comes back round.
   */
  outermostOf(id: string): string {
    const seen = new Set([id]);
    let at = id;
    for (let parent = this.parentOf(at); parent !== null; parent = this.parentOf(at)) {
      if (seen.has(parent) || !holdsBlocks(this.handles.kind(parent))) break;
      seen.add(parent);
      at = parent;
    }
    return at;
  }

  /**
   * The board's comment threads (#208, ADR-0192), checked, oldest first. A board that never held
   * one reads none and its document is not changed by the read.
   */
  override comments(): CommentThread[] {
    return this.internalComments.threads();
  }

  /**
   * One comment thread, or undefined.
   */
  comment(id: string): CommentThread | undefined {
    return typeof id === "string" && ITEM_ID.test(id)
      ? this.internalComments.thread(id)
      : undefined;
  }

  /**
   * The people and agents the board's comments name as writers or mentions, by name: who a new
   * mention can name here.
   */
  commentAuthors(): CommentAuthor[] {
    return this.internalComments.authors();
  }

  /**
   * Starts a comment thread with its first message, written by `author` at `now` (ADR-0192). The
   * board stamps both; an edit never carries them. Refused with `exists`, `missing` or
   * `bad_comment` (see `CommentStore.add`).
   */
  addComment(
    id: string,
    anchor: unknown,
    message: unknown,
    author: CommentAuthor,
    now: number,
  ): void {
    this.internalComments.add(checkId(id, "comment"), anchor, message, author, now);
  }

  /**
   * Adds a message to a comment thread, written by `author` at `now`.
   */
  replyComment(id: string, message: unknown, author: CommentAuthor, now: number): void {
    this.internalComments.reply(checkId(id, "comment"), message, author, now);
  }

  /**
   * Rewrites a message `author` wrote; `not_author` for anyone else's.
   */
  editComment(id: string, message: unknown, author: CommentAuthor, now: number): void {
    this.internalComments.edit(checkId(id, "comment"), message, author, now);
  }

  /**
   * Takes a message `author` wrote out of its thread; the thread's first message takes the thread.
   */
  removeCommentMessage(id: string, message: string, author: CommentAuthor): void {
    this.internalComments.removeMessage(
      checkId(id, "comment"),
      checkId(message, "message"),
      author,
    );
  }

  /**
   * Deletes a comment thread; only the writer who started it, or the board itself when `author`
   * is null (an undo of placing it).
   */
  removeComment(id: string, author: CommentAuthor | null): void {
    this.internalComments.remove(checkId(id, "comment"), author);
  }

  /**
   * Moves a comment thread's pin to the board, a block or a connector.
   */
  moveComment(id: string, anchor: unknown): void {
    this.internalComments.move(checkId(id, "comment"), anchor);
  }

  /**
   * Puts a deleted comment thread back whole. For an undo or a redo only.
   */
  restoreComment(thread: unknown): void {
    this.internalComments.restore(thread);
  }

  /**
   * Resolves a comment thread, or reopens it with `resolved` false, as `by` at `now` (#209,
   * ADR-0188). A thread is resolved only while it has no message newer than the one it was
   * resolved at.
   */
  resolveComment(
    id: string,
    resolved: boolean,
    by: CommentAuthor,
    now: number,
  ): void {
    this.internalComments.resolve(checkId(id, "comment"), resolved, by, now);
  }

  /**
   * How far `reader` has read each comment thread: thread id to the last message read.
   */
  commentReads(reader: CommentAuthor): Map<string, string> {
    return this.internalComments.readPoints(reader);
  }

  /**
   * Marks a comment thread read by `reader` up to `message`, or its newest message.
   */
  markCommentRead(reader: CommentAuthor, id: string, message?: string): void {
    this.internalComments.markRead(
      reader,
      checkId(id, "comment"),
      message === undefined ? undefined : checkId(message, "message"),
    );
  }

  /**
   * Marks a comment thread unread by `reader`: its newest message from another writer is new again.
   */
  markCommentUnread(reader: CommentAuthor, id: string): void {
    this.internalComments.markUnread(reader, checkId(id, "comment"));
  }

  /**
   * Marks every comment thread read by `reader`.
   */
  markAllCommentsRead(reader: CommentAuthor): void {
    this.internalComments.markAllRead(reader);
  }

  /**
   * The point a fraction `along` along a connector, on the straight line between its ends (a block's
   * center, or a free end's point); undefined when the connector or a block it joins is gone.
   */
  protected override connectorPoint(id: string, along: number): PinPlace | undefined {
    const connector = this.connector(id);
    if (connector === undefined) return undefined;
    const from = this.endPlace(connector.from);
    const to = this.endPlace(connector.to);
    return from === undefined || to === undefined ? undefined : alongLine(from, to, along);
  }

  /**
   * Where a connector end lies: a block's center or a free end's point.
   */
  protected endPlace(end: ConnectorTarget): PinPlace | undefined {
    if (typeof end !== "string") return { x: end.x, y: end.y };
    const block = this.block(end);
    return block === undefined ? undefined : { x: block.x + block.w / 2, y: block.y + block.h / 2 };
  }

  /**
   * Locks a block in place, naming who locked it, or unlocks it (#132, ADR-0071). Both fields are
   * written together, so a lock and an unlock made at once by two replicas settle on one of them
   * everywhere. Refused with `missing` for no such block, and `bad_text` for an owner that is not
   * a person or an agent with a name.
   */
  setLocked(id: string, locked: boolean, by: LockOwner | null): void {
    const block = this.internalBlock(id);
    if (typeof locked !== "boolean") {
      throw new BoardError("bad_number", "locked must be true or false");
    }
    const owner = by === null ? null : check(LOCK_OWNER, by, "lockedBy");
    if (owner !== null && !owner.ok) {
      throw new BoardError("bad_text", `${owner.problem.path} ${owner.problem.message}`);
    }
    block.set("locked", locked);
    this.handles.wrote(id, "locked", locked);
    if (locked && owner !== null) {
      const lockedBy = { kind: owner.value.kind, name: owner.value.name };
      block.set("lockedBy", lockedBy);
      this.handles.wrote(id, "lockedBy", lockedBy);
    } else {
      block.delete("lockedBy");
      this.handles.wrote(id, "lockedBy", undefined);
    }
  }

  /**
   * Records `by` as the last writer of block `id`'s text (#206, ADR-0185), when its kind records
   * an author (a sticky); a block of any other kind is left as it is. Called by the collaboration
   * server with the writer of the change, never from an edit, so no client names an author. A
   * writer already recorded is not written again, so a run of keystrokes writes it once. Answers
   * whether the block now names `by`. Refused with `missing` for no such block and `bad_text` for
   * an author that is not a person or an agent with a name.
   */
  stampAuthor(id: string, by: BlockAuthor): boolean {
    const { block, kind } = this.blockOfKind(id);
    if (blockDefinition(kind)?.fields.author !== true) return false;
    const author = check(BLOCK_AUTHOR, by, "author");
    if (!author.ok) {
      throw new BoardError("bad_text", `${author.problem.path} ${author.problem.message}`);
    }
    const stored = check(BLOCK_AUTHOR, this.handles.stored(id, "author"));
    if (
      stored.ok && stored.value.kind === author.value.kind &&
      stored.value.name === author.value.name
    ) {
      return true;
    }
    const value = { kind: author.value.kind, name: author.value.name };
    block.set("author", value);
    this.handles.wrote(id, "author", value);
    return true;
  }

  /**
   * Records `by` and `at` as the last change to block `id` (#227, ADR-0226), and as its making when
   * `making`. Called by the collaboration server once per block per command, with the writer it
   * knows and its own clock, never from an edit, so no client names a stamp. A block that is not
   * there is left alone (a command may add a block and remove it again). Refused with `bad_text`
   * for a writer that is not a person or an agent with a name, or a time that is not a whole
   * number of milliseconds.
   */
  stampChange(id: string, by: BlockAuthor, at: number, making: boolean): void {
    this.stamper(by, at)(id, making);
  }

  /**
   * The function that stamps blocks with one writer and one time, for a command that stamps many
   * blocks (`cards.collapse.10k`): `stamper(by, at)(id, making)` does what `stampChange(id, by, at,
   * making)` does. The writer and the time are checked once, on the first block that is there,
   * rather than once per block, which took about 4 ms of the 10,000 card collapse. A call that
   * finds no block, or a command that stamps none, checks nothing and refuses nothing, as
   * `stampChange` does.
   */
  stamper(by: BlockAuthor, at: number): (id: string, making: boolean) => void {
    let stamp: BlockStamp | null = null;
    return (id, making) => {
      checkId(id, "block");
      const block = this.handles.map(id);
      // A later version's block is never stamped: only a move's own fields are written to it.
      if (block === null || !isBlockKind(this.handles.kind(id))) return;
      if (stamp === null) {
        const checked = check(BLOCK_STAMP, { kind: by.kind, name: by.name, at }, "stamp");
        if (!checked.ok) {
          throw new BoardError("bad_text", `${checked.problem.path} ${checked.problem.message}`);
        }
        stamp = checked.value;
      }
      // A clock that went backward since the block was made never puts its last change before
      // its making: the change reads as at the making. A block with no `created` (one written
      // before stamps) is not parsed, which would only build a refusal to throw away.
      const kept: unknown = this.handles.stored(id, "created");
      const made = kept === undefined ? null : check(BLOCK_STAMP, kept);
      const time = made !== null && made.ok && made.value.at > stamp.at ? made.value.at : stamp.at;
      const value = { kind: stamp.kind, name: stamp.name, at: time };
      block.set("edited", value);
      this.handles.wrote(id, "edited", value);
      // A block written before stamps stays without a `created`: nobody can say who made it.
      if (!making) return;
      block.set("created", value);
      this.handles.wrote(id, "created", value);
    };
  }

  /**
   * Puts back the stamps a block held when it was removed (#227, ADR-0226), for an undo or a redo
   * that brings the block back whole. Called by the collaboration server with stamps it read from
   * the board itself, never with ones an edit named. Either stamp may be left out. Refused with
   * `bad_text` for a stamp that is not a writer, a name and a time.
   */
  restoreStamps(id: string, created?: BlockStamp, edited?: BlockStamp): void {
    checkId(id, "block");
    const block = this.handles.map(id);
    if (block === null) return;
    for (const [key, given] of [["created", created], ["edited", edited]] as const) {
      if (given === undefined) continue;
      const stamp = check(BLOCK_STAMP, given, key);
      if (!stamp.ok) {
        throw new BoardError("bad_text", `${stamp.problem.path} ${stamp.problem.message}`);
      }
      const value = { kind: stamp.value.kind, name: stamp.value.name, at: stamp.value.at };
      block.set(key, value);
      this.handles.wrote(id, key, value);
    }
  }

  /**
   * Sets the dots block `id` received in a dot vote, or with null takes the count away (#1010,
   * ADR-0243). Called by the collaboration server when a vote ends or the next one starts, never
   * from an edit, so no client names a count. A block that is not there is left alone (it may have
   * been removed during the vote). Refused with `bad_number` for a count that is not a whole number
   * from 1 to MAX_VOTES.
   */
  setVotes(id: string, votes: number | null): void {
    checkId(id, "block");
    const block = this.handles.map(id);
    if (block === null) return;
    if (votes === null) {
      block.delete("votes");
      this.handles.wrote(id, "votes", undefined);
      return;
    }
    const count = check(BLOCK_VOTES, votes, "votes");
    if (!count.ok) {
      throw new BoardError("bad_number", `${count.problem.path} ${count.problem.message}`);
    }
    block.set("votes", count.value);
    this.handles.wrote(id, "votes", count.value);
  }

  /**
   * Whether a block is locked and who locked it, read from its own two fields, a later version's
   * block too (#1570); undefined for no such block. What the lock rule and an undo read.
   */
  lockOf(id: string): BlockLock | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    if (this.handles.map(id) === null || typeof this.handles.kind(id) !== "string") return;
    // Both fields are read once per command while the board keeps handles (#132).
    if (this.handles.stored(id, "locked") !== true) return UNLOCKED;
    const owner = check(LOCK_OWNER, this.handles.stored(id, "lockedBy"));
    return { locked: true, by: owner.ok ? owner.value : null };
  }

  /**
   * Locks a connector in place, naming who locked it, or unlocks it (#1099, ADR-0300). Both fields
   * are written together, as a block's are. Refused with `missing` for no such connector and
   * `bad_text` for an owner that is not a person or an agent with a name.
   */
  setConnectorLocked(id: string, locked: boolean, by: LockOwner | null): void {
    const connector = this.connectorMap(id);
    if (typeof locked !== "boolean") {
      throw new BoardError("bad_number", "locked must be true or false");
    }
    const owner = by === null ? null : check(LOCK_OWNER, by, "lockedBy");
    if (owner !== null && !owner.ok) {
      throw new BoardError("bad_text", `${owner.problem.path} ${owner.problem.message}`);
    }
    if (locked) {
      connector.set("locked", true);
      if (owner === null) connector.delete("lockedBy");
      else connector.set("lockedBy", { kind: owner.value.kind, name: owner.value.name });
    } else {
      connector.delete("locked");
      connector.delete("lockedBy");
    }
    this.places?.touch("connector", id);
  }

  /**
   * Whether a connector is locked and who locked it; undefined for no such connector. What the
   * lock rule and an undo read.
   */
  connectorLockOf(id: string): BlockLock | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    const connector = this.internalConnectors.get(id);
    if (!(connector instanceof LoroMap)) return undefined;
    if (connector.get("locked") !== true) return UNLOCKED;
    const owner = check(LOCK_OWNER, connector.get("lockedBy"));
    return { locked: true, by: owner.ok ? owner.value : null };
  }

  /**
   * The ids of every locked connector, in the order the board lists them: what
   * `board.block.unlock_all` unlocks along with the blocks.
   */
  lockedConnectors(): string[] {
    const found: string[] = [];
    for (const [id, value] of this.internalConnectors.entries()) {
      if (value instanceof LoroMap && ITEM_ID.test(id) && value.get("locked") === true) {
        found.push(id);
      }
    }
    return found;
  }

  /**
   * Whether a block is locked, read from its `locked` field alone, without who locked it; undefined
   * for no such block. What an undo of a lock edit sets back, cheaply for 10,000 blocks.
   */
  isLocked(id: string): boolean | undefined {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
    if (this.handles.map(id) === null) return undefined;
    return this.handles.stored(id, "locked") === true;
  }

  /**
   * The ids of every locked block, read from each block's `locked` field alone (no block is read
   * whole), in the order the board lists them: what `board.block.unlock_all` unlocks. While the
   * board keeps handles, each block's map, flag and kind are kept as read, so the change that
   * unlocks them reads none of them again (#132).
   */
  lockedBlocks(): string[] {
    const found: string[] = [];
    for (const [id, value] of this.internalBlocks.entries()) {
      if (!(value instanceof LoroMap) || !ITEM_ID.test(id)) continue;
      // The lock first: reading a block's kind costs more than its flag, so only locked ones are.
      const locked: unknown = value.get("locked");
      if (locked !== true) {
        this.handles.seen(id, value, "locked", locked, null);
        continue;
      }
      const kind: unknown = value.get("kind");
      this.handles.seen(id, value, "locked", locked, { kind });
      if (isBlockKind(kind)) found.push(id);
    }
    return found;
  }
}
