/**
 * @module
 *
 * The board's frame order, reactions, pictures, contents, tables, conversions, tags and layers.
 */
import { LoroMap } from "loro-crdt";
import { hasRoot, loroOf } from "./crdt.ts";
import {
  type BlockKind,
  BOARD_BACKGROUND_NAME,
  type BoardBackgroundName,
  type ImageAsset,
  isReactionEmoji,
  isStackKey,
  type Layer,
  LOCK_OWNER,
  MAX_BLOCK_REACTIONS,
  MAX_BLOCK_TAGS,
  MAX_BOARD_TAGS,
  MAX_REACTORS,
  type Reaction,
  type Reactor,
  type StackedItem,
  START_VIEW,
  type StartView,
  STYLE_FIELDS,
  type StyleField,
  type TableEdit,
  TAG,
  type Tag,
  TAG_ID,
  tagNamed,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import type { Block } from "./blocks/block.ts";
import {
  readTag,
  readTags,
  storedTagsOf,
  tagKey,
  TAGS_ROOT,
  tagsOfBlock,
  withCarriedTags,
} from "./boardTags.ts";
import { isBoardColor } from "./palette.ts";
import { readLayers } from "./boardLayers.ts";
import { blockDefinition } from "./blocks/registry.ts";
import {
  carryStyle,
  conversionProblem,
  isConvertibleKind,
  kindProblem,
} from "./blocks/conversion.ts";
import { CONTENT_KEY } from "./blocks/contentPointer.ts";
import type { ContentPointer } from "@notorious/protocol/contentPointer";
import { ITEM_ID } from "./limits.ts";
import { reactionKey, storedReactionsOf } from "./blockReactions.ts";
import { BlockPlaces } from "./blockPlaces.ts";
import { editTable } from "./tableStore.ts";
import { FIRST_STACK_KEY, keyAfter, placeRun } from "./blocks/stackKeys.ts";
import { type StackBand } from "./blocks/stackOrder.ts";
import { BACKGROUND_KEY, BoardError, type FlipFlags, START_VIEW_KEY } from "./boardTypes.ts";
import {
  checkContent,
  checkFlips,
  checkFrameOrder,
  checkImage,
  checkRotation,
  checkZ,
  refuseUntagged,
  TABLE_REFUSAL,
  writeFlips,
  writeRotation,
} from "./boardChecks.ts";
import { KEPT_STYLE_KEY, STYLE_KEYS } from "./boardStyles.ts";
import { BoardLoading } from "./boardLoading.ts";

/**
 * The board's frame order, reactions, pictures, contents, tables, conversions, tags and layers.
 */
export abstract class BoardEdits extends BoardLoading {
  protected abstract connectorMap(id: string): LoroMap;
  protected abstract layersRoot(create: boolean): LoroMap | null;
  protected abstract get placeIndex(): BlockPlaces;

  /**
   * Gives frame `id` its place in the board's order of frames, a stacking key, or with null takes
   * it away so the frame comes after every keyed frame, in reading order (#139, ADR-0205). Refused
   * with `bad_block` for a kind that does not frame, `bad_z` for a key that is no stacking key, and
   * `missing` for no such block. Two writers placing one frame at once resolve to one key on every
   * replica; two frames given one key read in id order.
   */
  setFrameOrder(id: string, frameOrder: string | null): void {
    const { block, kind } = this.blockOfKind(id);
    if (frameOrder === null) {
      checkFrameOrder(kind, FIRST_STACK_KEY);
      block.delete("frameOrder");
      return;
    }
    block.set("frameOrder", checkFrameOrder(kind, frameOrder));
  }

  /**
   * Adds the reaction of `reactor` with `emoji` to a block, or with `on` false takes it back
   * (#232, ADR-0184). Only that reactor's own reaction is touched. Any kind takes reactions, and a
   * lock does not stop them. Refused with `missing` for no such block, `bad_text` for anything but
   * exactly one emoji, `bad_id` for a reactor that is not a kind and a name, and `bad_block` for a
   * new emoji on a block that already holds MAX_BLOCK_REACTIONS or a new reactor under an emoji
   * that already lists MAX_REACTORS. Adding a reaction already there, or taking back one that is
   * not, changes nothing.
   */
  setReaction(id: string, emoji: string, reactor: Reactor, on: boolean): void {
    const { block } = this.blockOfKind(id);
    if (!isReactionEmoji(emoji)) {
      throw new BoardError("bad_text", "emoji must be exactly one emoji");
    }
    const owner = check(LOCK_OWNER, reactor, "reactor");
    if (!owner.ok) {
      throw new BoardError("bad_id", "reactor must be a person or an agent and a name");
    }
    // The key is the reactor's own, so only their reaction is added or taken back.
    const key = reactionKey(owner.value, emoji);
    if (!on) {
      if (block.get(key) !== undefined) block.delete(key);
      return;
    }
    if (block.get(key) === true) return;
    // A new reaction is checked against the limits as the block reads now.
    const stored = storedReactionsOf(block.toJSON());
    const under = stored.find((reaction) => reaction.emoji === emoji);
    if (under === undefined && stored.length >= MAX_BLOCK_REACTIONS) {
      throw new BoardError(
        "bad_block",
        `a block holds reactions under at most ${MAX_BLOCK_REACTIONS} emoji`,
      );
    }
    if (under !== undefined && under.by.length >= MAX_REACTORS) {
      throw new BoardError("bad_block", `an emoji lists at most ${MAX_REACTORS} reactors`);
    }
    block.set(key, true);
  }

  /**
   * Whether `reactor` has reacted to a block with `emoji`; undefined for no such block or a value
   * that is no emoji or reactor. What an undo of a reaction reads.
   */
  hasReaction(id: string, emoji: string, reactor: Reactor): boolean | undefined {
    if (!ITEM_ID.test(id) || !isReactionEmoji(emoji)) return undefined;
    const block = this.internalBlocks.get(id);
    if (!(block instanceof LoroMap)) return undefined;
    const owner = check(LOCK_OWNER, reactor);
    return owner.ok ? block.get(reactionKey(owner.value, emoji)) === true : undefined;
  }

  /**
   * Sets an image's picture (#180, ADR-0124): another blob and its size when the picture is
   * replaced, or the same with another crop. The original files are never changed. Refused with
   * `bad_block` for a kind that shows no picture or a picture that is not one, and `missing` for no
   * such block.
   */
  setPicture(id: string, image: ImageAsset): void {
    const { block, kind } = this.blockOfKind(id);
    const checked = checkImage(kind, image);
    if (checked === null) throw new BoardError("bad_block", "image: this block shows no picture");
    block.set("image", checked);
  }

  /**
   * Points block `id` at its content document, written whole, or takes its pointer away for null
   * (ADR-0404 §2). Refused with `bad_block` for a kind that holds no content document. Who may
   * point at which asset is the collaboration server's to check before this runs.
   */
  setContent(id: string, content: ContentPointer | null): void {
    const { block, kind } = this.blockOfKind(id);
    const pointer = checkContent(kind, content);
    if (pointer === null) block.delete(CONTENT_KEY);
    else block.set(CONTENT_KEY, pointer);
  }

  /**
   * Changes one part of table `id` (#1250, ADR-0331): a column, a row, a cell, its view or a
   * row's files, as `edit` says (tableStore.ts). Two writers changing different parts at once
   * both keep theirs. Refused with `bad_block` for a block that is not a table, a cell that does
   * not fit its column's type or a table past its limits, and `missing` for no such block, row or
   * column.
   */
  editTable(id: string, edit: TableEdit): void {
    const { block, kind } = this.blockOfKind(id);
    const definition = blockDefinition(kind);
    if (definition?.fields.table !== true) {
      const noun = definition?.noun.indefinite ?? "this block";
      throw new BoardError("bad_block", `table: ${noun} holds no table`);
    }
    editTable(block, edit, TABLE_REFUSAL);
  }

  /**
   * Gives a block just added the reactions of the block it was copied from (#894, ADR-0184). A
   * reaction is a person's own, so `wanted` is never believed: an entry is written only when its
   * reactor is `writer`, or when the block `source` holds the same reaction on this board now.
   * Entries past the limits (MAX_BLOCK_REACTIONS emoji, MAX_REACTORS reactors under one) are left
   * out, as are entries that name no emoji or reactor; nothing here refuses. Answers how many
   * reactions were written. A block that is missing or already has reactions of its own gets none
   * (only a block just added is carried to).
   */
  carryReactions(
    id: string,
    wanted: readonly Reaction[],
    writer: Reactor,
    source?: string,
  ): number {
    const owner = check(LOCK_OWNER, writer);
    if (!owner.ok) return 0;
    return this.writeReactions(id, wanted, (reactor, emoji) => {
      const own = reactor.kind === owner.value.kind && reactor.name === owner.value.name;
      // The source block is the witness for everyone else: it holds the same reaction now.
      return own || (source !== undefined && source !== id &&
        this.hasReaction(source, emoji, reactor) === true);
    });
  }

  /**
   * Gives a block just put back by an undo or a redo the reactions it held when it was removed
   * (#894, ADR-0184). Only the collaboration server calls this, with edits it computed itself from
   * the board before the removal, so the board is the witness of every reactor; an edit a client
   * sends never reaches it. The same limits and the same refusals to write as `carryReactions`.
   */
  restoreReactions(id: string, held: readonly Reaction[]): number {
    return this.writeReactions(id, held, () => true);
  }

  /**
   * Writes the entries of `wanted` that `allowed` accepts into block `id`, which must hold no
   * reaction yet, up to the limits; answers how many were written.
   */
  protected writeReactions(
    id: string,
    wanted: readonly Reaction[],
    allowed: (reactor: Reactor, emoji: string) => boolean,
  ): number {
    // Only a block just added is written to: one that holds a reaction already is left as it is.
    if (!ITEM_ID.test(id)) return 0;
    const block = this.internalBlocks.get(id);
    if (!(block instanceof LoroMap) || storedReactionsOf(block.toJSON()).length > 0) return 0;
    let written = 0;
    let emoji = 0;
    for (const reaction of wanted) {
      if (!isReactionEmoji(reaction.emoji)) continue;
      if (emoji >= MAX_BLOCK_REACTIONS) break;
      let reactors = 0;
      for (const by of reaction.by) {
        if (reactors >= MAX_REACTORS) break;
        const reactor = check(LOCK_OWNER, by);
        if (!reactor.ok || reactor.value.name === "") continue;
        if (!allowed(reactor.value, reaction.emoji)) continue;
        const key = reactionKey(reactor.value, reaction.emoji);
        if (block.get(key) === true) continue;
        block.set(key, true);
        reactors++;
        written++;
      }
      if (reactors > 0) emoji++;
    }
    return written;
  }

  /**
   * Changes a sticky, a text block or a note into another of the three (#173, ADR-0225), keeping
   * its id, place, size, frame, connectors, text and every field both kinds take. Style fields the
   * new kind does not take leave the block and are kept in a hidden field under the kind they
   * left, and fields kept under the new kind are restored, so converting back restores a sticky's
   * color. The block must already fit the new kind (no title for a text block, only marks and
   * lists it takes, no tags, no turn, no fold where the kind has none), which `board.block.convert`
   * arranges with edits before this one. Refused with `bad_block` naming what does not fit or for
   * a kind that does not convert, `bad_text` for text past the new kind's limit, and `missing`
   * for no such block. Converting to the kind a block is changes nothing.
   */
  convertBlock(id: string, kind: BlockKind): void {
    const { block, kind: from } = this.blockOfKind(id);
    if (!isConvertibleKind(from) || !isConvertibleKind(kind)) {
      throw new BoardError("bad_block", kindProblem(from, kind));
    }
    if (from === kind) return;
    const current = this.block(id);
    const problem = current === undefined ? null : conversionProblem(current, kind);
    if (problem !== null) throw new BoardError("bad_block", problem);
    const stored = new Map<StyleField, string | number | boolean>();
    for (const field of STYLE_FIELDS) {
      const value: unknown = this.handles.stored(id, STYLE_KEYS[field]);
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        stored.set(field, value);
      }
    }
    const carry = carryStyle(stored, from, kind, this.handles.stored(id, KEPT_STYLE_KEY));
    for (const field of carry.drop) block.delete(STYLE_KEYS[field]);
    for (const [field, value] of carry.restore) block.set(STYLE_KEYS[field], value);
    if (carry.kept === null) block.delete(KEPT_STYLE_KEY);
    else block.set(KEPT_STYLE_KEY, carry.kept);
    block.set("kind", kind);
    // The kind is read once per block while handles are kept, so it is read again from here.
    this.handles.forget(id);
    this.places?.touch("block", id);
  }

  /**
   * Turns a block to `rotation` degrees clockwise about its center, stored in (-180, 180] and as no
   * key at 0 (ADR-0104); its place and size stay as they are. Refused with `bad_block` for a kind
   * that does not turn, `bad_number` for an angle that is no finite number within a million
   * degrees, and `missing` for no such block.
   */
  rotateBlock(id: string, rotation: number): void {
    const { block, kind } = this.blockOfKind(id);
    writeRotation(block, checkRotation(kind, rotation));
  }

  /**
   * Sets whether a block is mirrored left to right (`flipX`) and top to bottom (`flipY`) about its
   * center (#163, ADR-0218); a flag left out stays as it is, and its place, size and rotation stay
   * too (`board.block.flip` sends the moves and turns with it). Each is stored only while true.
   * Refused with `bad_block` for a kind that does not flip, `bad_number` for a flag that is not
   * true or false, and `missing` for no such block.
   */
  flipBlock(id: string, flags: FlipFlags): void {
    const { block, kind } = this.blockOfKind(id);
    writeFlips(block, checkFlips(kind, flags));
  }

  /**
   * A key above the top of `band`, for an item added without one (#187). When no key of at
   * most 64 characters fits above the top, the items at the top of the band are given new keys,
   * keeping their order, to make room: the rare case a long run of front moves leads to.
   */
  protected override keyAboveTop(band: StackBand): string {
    const order = this.placeIndex.order;
    const above = keyAfter(order.top(band)?.z ?? null);
    if (above !== null) return above;
    const entries = order.band(band);
    const room = placeRun(entries, entries.length, 1);
    for (const { entry, z } of room.neighbors) this.setZ(entry.item, entry.id, z);
    return room.placed[0] ?? FIRST_STACK_KEY;
  }

  /**
   * Sets a block's or a connector's stacking key, or with null takes it away so the item stacks
   * below every keyed one. Refused with `bad_z` for a key that is not one, and `missing` for no
   * such item.
   */
  setZ(item: StackedItem, id: string, z: string | null): void {
    const map = item === "block" ? this.internalBlock(id) : this.connectorMap(id);
    if (z === null) map.delete("z");
    else map.set("z", checkZ(z, "z"));
    this.places?.touch(item, id);
  }

  /**
   * A block's or a connector's stored stacking key, or null when it has none (or a malformed
   * one) or there is no such item: what an undo of a key change sets back.
   */
  zOf(item: StackedItem, id: string): string | null {
    if (typeof id !== "string" || !ITEM_ID.test(id)) return null;
    const map = (item === "block" ? this.internalBlocks : this.internalConnectors).get(id);
    if (!(map instanceof LoroMap)) return null;
    const z = map.get("z");
    return isStackKey(z) ? z : null;
  }

  /**
   * The board's start view (ADR-0088): the board rectangle a first visit shows, fitted to the
   * window; null for none. It lives in the document's `meta` map, read leniently: anything
   * stored there that is not a rectangle in range reads as none.
   */
  startView(): StartView | null {
    const stored = check(START_VIEW, loroOf(this.document).getMap("meta").get(START_VIEW_KEY));
    return stored.ok ? stored.value : null;
  }

  /**
   * Sets the board's start view, or clears it with null (ADR-0088). The rectangle is written as
   * one value, so two set at once settle on one of them everywhere. Refused with `bad_number`
   * for a rectangle out of range.
   */
  setStartView(rect: StartView | null): void {
    const meta = loroOf(this.document).getMap("meta");
    if (rect === null) {
      meta.delete(START_VIEW_KEY);
      return;
    }
    const checked = check(START_VIEW, rect, "rect");
    if (!checked.ok) {
      throw new BoardError("bad_number", `${checked.problem.path} ${checked.problem.message}`);
    }
    const { x, y, w, h } = checked.value;
    meta.set(START_VIEW_KEY, { x, y, w, h });
  }

  /**
   * The board's background (#222, ADR-0254): the name of one of eleven backgrounds, or null for
   * the theme's own ground. It lives in the document's `meta` map, read leniently: anything stored
   * there that is not one of the names (a name a later build added, a number, an object) reads as
   * none and is never rewritten by the read.
   */
  background(): BoardBackgroundName | null {
    const stored = check(
      BOARD_BACKGROUND_NAME,
      loroOf(this.document).getMap("meta").get(BACKGROUND_KEY),
    );
    return stored.ok ? stored.value : null;
  }

  /**
   * Sets the board's background, or clears it with null (#222, ADR-0254). The name is written as
   * one value, so two set at once settle on one of them everywhere. Refused with `bad_text` for a
   * name that is not one of the eleven.
   */
  setBackground(name: BoardBackgroundName | null): void {
    const meta = loroOf(this.document).getMap("meta");
    if (name === null) {
      meta.delete(BACKGROUND_KEY);
      return;
    }
    const checked = check(BOARD_BACKGROUND_NAME, name, "name");
    if (!checked.ok) {
      throw new BoardError("bad_text", `${checked.problem.path} ${checked.problem.message}`);
    }
    meta.set(BACKGROUND_KEY, checked.value);
  }

  /**
   * The board's tags (#231, ADR-0123), checked and in name order; an entry that is not a name and
   * a palette color reads as none.
   */
  tags(): Tag[] {
    // Read again only when the document moved on: a patch asks for the tags each time, and a
    // board of a thousand tags takes milliseconds to read and order.
    const loro = loroOf(this.document);
    const version = JSON.stringify(loro.frontiers());
    if (this.tagCache?.version === version) return [...this.tagCache.tags];
    const root = this.tagsRoot(false);
    const tags = root === null ? [] : readTags(root);
    this.tagCache = { version, tags };
    return [...tags];
  }

  /**
   * The document's `tags` root map, or null when no tag was ever added and `create` is false. Only
   * a write makes it: Loro records a root map once it is asked for, so a read that made it would
   * change the document's bytes, and two devices holding the same changes would differ.
   */
  protected tagsRoot(create: boolean): LoroMap | null {
    const loro = loroOf(this.document);
    if (!create && !hasRoot(loro, TAGS_ROOT)) return null;
    return loro.getMap(TAGS_ROOT);
  }

  /**
   * One of the board's tags, or undefined.
   */
  tag(id: string): Tag | undefined {
    if (!check(TAG_ID, id).ok) return undefined;
    const root = this.tagsRoot(false);
    return root === null ? undefined : readTag(id, root.get(id));
  }

  /**
   * Adds a tag to the board, or renames or recolors the tag with its id (ADR-0123). Refused with
   * `bad_text` for a name that is not 1 to 60 plain characters, `bad_style` for a color that is no
   * palette color's name, `exists` for a name another tag reads as (any case or look-alike), and
   * `bad_text` for a new tag past MAX_BOARD_TAGS.
   */
  setTag(tag: Tag): void {
    const read = check(TAG, tag, "tag");
    if (!read.ok) {
      const problem = read.problem.path.startsWith("tag.color") ? "bad_style" : "bad_text";
      throw new BoardError(problem, `${read.problem.path} ${read.problem.message}`);
    }
    const { id, name, color } = read.value;
    if (!isBoardColor(color)) {
      throw new BoardError("bad_style", `tag.color must be a palette color's name, not ${color}`);
    }
    // Unsorted: a check needs no order, and a board of a thousand tags checks a new one quickly.
    const root = this.tagsRoot(false);
    const tags = root === null ? [] : readTags(root, false);
    const same = tagNamed(tags, name, id);
    if (same !== undefined) throw new BoardError("exists", `a tag named ${same.name} exists`);
    const isNew = !tags.some((one) => one.id === id);
    if (isNew && tags.length >= MAX_BOARD_TAGS) {
      throw new BoardError("bad_text", `a board holds at most ${MAX_BOARD_TAGS} tags`);
    }
    this.tagsRoot(true)?.set(id, { name, color });
    this.tagCache = null;
  }

  /**
   * Takes a tag off the board (ADR-0123): the blocks that carry it read as without it, and putting
   * the tag back (an undo) shows it on them again. Refused with `missing` for no such tag.
   */
  removeTag(id: string): void {
    if (this.tag(id) === undefined) throw new BoardError("missing", `no tag ${id}`);
    this.tagsRoot(true)?.delete(id);
    this.tagCache = null;
  }

  /**
   * Puts tag `tag` on a block, or with `on` false takes it off (ADR-0123). Refused with `missing`
   * for no such block or, putting it on, no such tag; `bad_block` for a kind that takes no tags or
   * a block that already carries MAX_BLOCK_TAGS. Putting on a tag it carries, or taking off one it
   * does not, changes nothing.
   */
  setBlockTag(id: string, tag: string, on: boolean): void {
    const { block, kind } = this.blockOfKind(id);
    refuseUntagged(kind);
    if (!check(TAG_ID, tag).ok) throw new BoardError("bad_id", "tag must be a tag's id");
    const key = tagKey(tag);
    if (!on) {
      if (block.get(key) !== undefined) block.delete(key);
      return;
    }
    if (this.tag(tag) === undefined) throw new BoardError("missing", `no tag ${tag}`);
    if (block.get(key) === true) return;
    if (this.tagsOf(block.toJSON()).length >= MAX_BLOCK_TAGS) {
      const noun = blockDefinition(kind)?.noun.indefinite ?? "a block";
      throw new BoardError("bad_block", `${noun} carries at most ${MAX_BLOCK_TAGS} tags`);
    }
    block.set(key, true);
  }

  /**
   * Whether a block stores tag `tag` as carried, whether or not the board still has the tag;
   * undefined for no such block. What an undo of a tag put on or taken off reads.
   */
  carriesTag(id: string, tag: string): boolean | undefined {
    if (!ITEM_ID.test(id) || !check(TAG_ID, tag).ok) return undefined;
    const block = this.internalBlocks.get(id);
    if (!(block instanceof LoroMap)) return undefined;
    return block.get(tagKey(tag)) === true;
  }

  /**
   * The blocks that store any of `tags` as carried, whether or not the board still has them: the
   * blocks whose chips change when one of those tags is added, renamed, recolored or removed.
   */
  blocksCarrying(tags: ReadonlySet<string>): string[] {
    const keys = [...tags].map(tagKey);
    const found: string[] = [];
    for (const id of this.internalBlocks.keys()) {
      const block = this.internalBlocks.get(id);
      if (!(block instanceof LoroMap) || !ITEM_ID.test(id)) continue;
      if (keys.some((key) => block.get(key) === true)) found.push(id);
    }
    return found;
  }

  /**
   * The ids of the board's tags a block's stored value carries, in the board's order.
   */
  protected tagsOf(value: unknown, tags?: readonly Tag[]): string[] {
    const stored = storedTagsOf(value);
    return stored.length === 0 ? [] : tagsOfBlock(stored, tags ?? this.tags());
  }

  /**
   * A block read with the tags it carries, left out when it carries none.
   */
  protected tagged(block: Block, value: unknown, tags?: readonly Tag[]): Block {
    const stored = storedTagsOf(value);
    return stored.length === 0 ? block : withCarriedTags(block, stored, tags ?? this.tags());
  }

  /**
   * The board's layers (#135, ADR-0134), checked, from the bottom up, Default always among them; an
   * entry that is not a name, a key and two flags reads as none.
   */
  layers(): Layer[] {
    // Read again only when the document moved on: every block's layer is read against them.
    const loro = loroOf(this.document);
    const version = JSON.stringify(loro.frontiers());
    if (this.layerCache?.version === version) return [...this.layerCache.layers];
    const layers = readLayers(this.layersRoot(false));
    this.layerCache = { version, layers };
    return [...layers];
  }
}
