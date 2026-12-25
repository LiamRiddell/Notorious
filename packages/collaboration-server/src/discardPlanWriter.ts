/**
 * @module
 * Turns a thread's claims into the commands that put every claimed part back, checked against the
 * board at the end of the history (ADR-0055, ADR-0180, ADR-0671): connectors off, blocks off, blocks
 * back, parts back in the order the board accepts them, connectors back, then the further run. Split
 * from `threadDiscard.ts`, which decides the claims.
 */
import {
  blockDefinition,
  type HistoryBlock,
  type HistoryConnector,
  holdsBlocks,
} from "@notorious/model";
import { sliceFormat } from "@notorious/model/blocks";
import {
  type CommandCall,
  type ConnectorTarget,
  DEFAULT_LAYER,
  DEFAULT_LAYER_ID,
  type Layer,
  MAX_BOARD_TAGS,
  MAX_LAYERS,
  MAX_LEFT_OUT_PICTURES,
  type Reactor,
  sameReactor,
} from "@notorious/protocol";
import {
  addInput,
  connectCall,
  idCalls,
  inRunOrder,
  leavesEmbed,
  takesPart,
  withPart,
} from "./discardCalls.ts";
import { type Aspect, type Claim, Claims, PARTS, sameConnector } from "./discardClaims.ts";
import { planDefinitions } from "./discardDefinitions.ts";
import { lookCalls } from "./discardLooks.ts";
import { extraPartCalls, type PartNames } from "./discardParts.ts";
import { type DiscardPlan, MAX_RESTORED_REACTIONS } from "./discardPlan.ts";
import {
  textPieces,
  type WrittenBack,
  writtenBack,
  writtenCalls,
  writtenInserts,
  type WrittenText,
} from "./discardWriting.ts";
import { type ReplayIndex } from "./replayIndex.ts";

/**
 * The deepest chain of frames followed when checking that a restored frame makes no loop, as
 * the board does.
 */
const MAX_FRAME_DEPTH = 64;

/**
 * A block to add back: its fields and text, with how that was formatted, as they were before the
 * thread removed it, and the point it is taken from, just before the thread first changed it.
 */
interface Readd extends WrittenText {
  readonly fields: HistoryBlock;
  readonly from: number;
}

/**
 * Turns the thread's claims into commands, checked against the board at the end of the
 * history.
 */
export class PlanWriter {
  readonly #index: ReplayIndex;
  readonly #claims: Claims;
  readonly #last: number;
  readonly #disconnects: CommandCall[] = [];
  readonly #removes = new Set<string>();
  /**
   * The blocks the plan removes and adds back under the same id, because the thread changed their
   * kind.
   */
  readonly #swapped = new Set<string>();
  /**
   * The blocks the thread locked in place that the plan changes or removes, unlocked first
   * because a locked block refuses every change, and those it locks again once changed.
   */
  readonly #unlocks = new Set<string>();
  readonly #relocks = new Set<string>();
  /**
   * The blocks the plan only locks again. They are not locked as the run starts, so they need no
   * further run, where a hold on one would refuse the lock once the rest had gone back.
   */
  readonly #onlyLocks = new Set<string>();
  readonly #readds = new Map<string, Readd>();
  readonly #restores: CommandCall[] = [];
  /**
   * The moves of blocks to layers, each with how deep the block sits in frames: moving a frame to a
   * layer takes what it holds along, so the frames go first and what they hold goes where it was.
   */
  readonly #layerMoves: { readonly depth: number; readonly calls: CommandCall[] }[] = [];
  readonly #connects: CommandCall[] = [];
  /**
   * The connectors the plan takes off or draws, each as it is once the plan has run: null for one
   * taken off.
   */
  readonly #redrawn = new Map<string, HistoryConnector | null>();
  /**
   * Each block's frame once the plan has run, for the loop check.
   */
  readonly #parents = new Map<string, string | null>();
  /**
   * What the blocks added back need besides their add: the blocks to fold and to lock, each of
   * the board's tags by id with its name at the end of the history and the blocks to carry it,
   * and the names of the tags and layers left out.
   */
  readonly #folds: string[] = [];
  /**
   * The resizes of link cards that leave their embed view: a resize keeps a card in embed view at
   * 16:9, and the board decides that before the run starts, so these go in the further run. The
   * first run changes each of these cards, so a hold on one refuses it before anything goes back.
   */
  readonly #resizes: CommandCall[] = [];
  readonly #leaving = new Set<string>();
  readonly #locks: string[] = [];
  readonly #tagged = new Map<string, { readonly name: string; readonly ids: string[] }>();
  readonly #tagsLeftOut = new Set<string>();
  readonly #layersLeftOut = new Set<string>();
  /**
   * The pictures whose file the vault doesn't have, those the plan puts back, and the blocks whose
   * picture it leaves out because its file is gone (#4352).
   */
  readonly #gone: ReadonlySet<string>;
  readonly #pictures = new Set<string>();
  readonly #picturesLeftOut = new Set<string>();
  /**
   * The reactions of the one who discards that the blocks added back held, one `board.block.react`
   * call each, and how many of other people's were left off (#894, ADR-0184).
   */
  readonly #reacts: CommandCall[] = [];
  readonly #self: Reactor | null;
  #reactionsLeftOut = 0;
  #restored = 0;
  #connectorsRestored = 0;
  #kept = 0;

  constructor(
    index: ReplayIndex,
    claims: Claims,
    self: Reactor | null = null,
    gone: ReadonlySet<string> = new Set(),
  ) {
    this.#index = index;
    this.#claims = claims;
    this.#self = self;
    this.#gone = gone;
    this.#last = index.length - 1;
  }

  /**
   * What the commands of a block's tags and layer name, as the board names them at the end of the
   * history, and where a tag or layer that cannot be put back is noted by its name from `from`.
   */
  readonly #names: PartNames = {
    tagName: (id) => this.#index.tagAt(id, this.#last)?.name ?? null,
    layer: (id): Layer | null => {
      if (id === undefined || id === DEFAULT_LAYER_ID) return DEFAULT_LAYER;
      return this.#index.layerAt(id, this.#last);
    },
    leftOutTag: (id, from) => {
      this.#tagsLeftOut.add(this.#index.tagAt(id, from)?.name ?? id);
    },
    leftOutLayer: (id, from) => {
      this.#layersLeftOut.add(
        id === undefined ? DEFAULT_LAYER.name : this.#index.layerAt(id, from)?.name ?? id,
      );
    },
  };

  /**
   * Decides every claim, then answers the commands in the order the board accepts them:
   * connectors off, blocks off, blocks back (frames before what they hold), fields back, and
   * connectors back.
   */
  write(changes: number): DiscardPlan {
    // Existence is decided first, since the connectors and the other parts depend on it, and the
    // connectors before the parts, since a fold goes back only on a block that leads somewhere.
    for (const [id, parts] of this.#claims.blocks) this.#decideExistence(id, parts);
    for (const [id, claim] of this.#claims.connectors) this.#decideConnector(id, claim);
    this.#connectSwapped();
    for (const [id, parts] of this.#claims.blocks) this.#decideParts(id, parts);
    const readds = this.#readdCalls();
    const { run, afterwards } = this.#followUpCalls();
    // The tags and layers go last: a tag or a layer the thread made is taken off the board only
    // once no block of the thread's is on it.
    const definitions = planDefinitions(this.#index, this.#claims.definitions);
    for (const name of definitions.tagsLeftOut) this.#tagsLeftOut.add(name);
    for (const name of definitions.layersLeftOut) this.#layersLeftOut.add(name);
    this.#restored += definitions.restored;
    this.#kept += definitions.kept;
    const calls = [
      ...definitions.first,
      ...this.#disconnects,
      ...idCalls("board.block.unlock", [...this.#unlocks], {}),
      ...[...this.#removes].map((id) => ({ command: "board.block.remove", input: { id } })),
      ...readds,
      ...this.#restores,
      ...this.#layerMoves.sort((left, right) => left.depth - right.depth).flatMap((move) =>
        move.calls
      ),
      ...this.#connects,
      ...run,
      ...idCalls("board.block.lock", [...this.#onlyLocks], {}),
      ...definitions.calls,
    ];
    return {
      calls,
      // The locks go back in a further run: the board decides what a lock command does before
      // the run starts, and it still sees the block locked, so it would leave it as it is.
      afterwards: [
        ...this.#resizes,
        ...afterwards,
        ...idCalls("board.block.lock", [...this.#relocks], {}),
      ],
      changes,
      restored: this.#restored,
      connectorsRestored: this.#connectorsRestored,
      kept: this.#kept,
      tagsLeftOut: [...this.#tagsLeftOut].sort().slice(0, MAX_BOARD_TAGS),
      layersLeftOut: [...this.#layersLeftOut].sort().slice(0, MAX_LAYERS),
      reactionsLeftOut: this.#reactionsLeftOut,
      pictures: [...this.#pictures].sort(),
      picturesLeftOut: {
        count: this.#picturesLeftOut.size,
        blocks: [...this.#picturesLeftOut].sort().slice(0, MAX_LEFT_OUT_PICTURES),
      },
    };
  }

  /**
   * True when `image` may go back on block `id`, and notes it as one the plan puts back. When its
   * file is gone the block is noted as left out instead.
   */
  #pictureBack(id: string, image: HistoryBlock["image"]): boolean {
    if (image === undefined) return true;
    if (this.#gone.has(image.asset)) {
      this.#picturesLeftOut.add(id);
      return false;
    }
    this.#pictures.add(image.asset);
    return true;
  }

  /**
   * The follow-up commands of the blocks added back: their folds, then their locks in the same
   * run when no tag goes back. A tag is put on by name only on a block the board already has,
   * so the tags go in a further run, and the locks after them, since a locked block refuses a
   * tag.
   */
  #followUpCalls(): { run: CommandCall[]; afterwards: CommandCall[] } {
    const folds = idCalls("board.block.fold", this.#folds, { folded: true });
    const locks = idCalls("board.block.lock", this.#locks, {});
    // A reaction is put back before the lock: it is allowed on a locked block, and on a block just
    // added, so it needs neither the tags' further run nor the lock's order.
    const reacts = this.#reacts;
    const tags = [...this.#tagged.values()].flatMap(({ name, ids }) =>
      idCalls("board.block.tag", ids, { name })
    );
    if (tags.length === 0) return { run: [...folds, ...reacts, ...locks], afterwards: [] };
    return { run: [...folds, ...reacts], afterwards: [...tags, ...locks] };
  }

  /**
   * True when block `id` exists once the plan has run.
   */
  #existsAfter(id: string): boolean {
    if (this.#readds.has(id)) return true;
    return this.#index.fieldsAt(id, this.#last) !== null && !this.#removes.has(id);
  }

  /**
   * Draws connector `id` as `fields` says, after the blocks are back.
   */
  #connect(id: string, fields: HistoryConnector): void {
    this.#connects.push(connectCall(id, fields));
    this.#redrawn.set(id, fields);
  }

  /**
   * Takes connector `id` off, before any block goes.
   */
  #disconnect(id: string): void {
    this.#disconnects.push({ command: "board.connector.remove", input: { id } });
    this.#redrawn.set(id, null);
  }

  /**
   * True when a connector leads from block `id` to another block once the plan has run. The board
   * refuses to fold a block that leads nowhere, and with it the whole run.
   */
  #leadsOn(id: string): boolean {
    return [...this.#index.connectorsOf(id)].some((connector) => {
      const redrawn = this.#redrawn.get(connector);
      const after = redrawn === undefined
        ? this.#index.connectorFieldsAt(connector, this.#last)
        : redrawn;
      if (after === null || after.from !== id) return false;
      if (typeof after.to !== "string" || after.to === id) return false;
      // A block the plan takes off takes its connectors with it, but for those drawn again.
      return redrawn !== undefined || !(this.#removes.has(id) || this.#removes.has(after.to));
    });
  }

  /**
   * Decides whether a block the thread added or removed is removed or added back. A block that
   * exists before and after with the same kind is left to its parts.
   */
  #decideExistence(id: string, parts: ReadonlyMap<Aspect, Claim>): void {
    const claim = parts.get("exists");
    if (claim === undefined) return;
    const before = this.#index.fieldsAt(id, claim.from);
    const now = this.#index.fieldsAt(id, this.#last);
    if (before === null && now === null) return;
    if (before !== null && now !== null && before.kind === now.kind) return;
    if (claim.spoiled) {
      this.#kept++;
      return;
    }
    const readd = before === null ? null : this.#readdOf(id, parts, claim.from, before);
    // A picture is nothing without its file, so its block stays away, or as the kind it is now.
    if (readd !== null && !this.#pictureBack(id, readd.fields.image)) return;
    this.#restored++;
    if (now !== null) this.#removes.add(id);
    // A block the thread locked refuses its removal until it is unlocked.
    if (now !== null && now.locked) this.#unlocks.add(id);
    if (readd !== null) this.#readds.set(id, readd);
    if (now !== null && readd !== null) this.#swapped.add(id);
  }

  /**
   * Draws again each connector on a block the plan removes and adds back under its own id (a
   * block the thread changed the kind of), which the removal takes with it and no claim of the
   * thread's names.
   */
  #connectSwapped(): void {
    const drawn = new Set<string>();
    for (const id of this.#swapped) {
      for (const connector of this.#index.connectorsOf(id)) {
        const now = this.#index.connectorFieldsAt(connector, this.#last);
        if (now === null || drawn.has(connector) || this.#claims.connectors.has(connector)) {
          continue;
        }
        drawn.add(connector);
        const exists = (end: ConnectorTarget) => typeof end !== "string" || this.#existsAfter(end);
        if (!exists(now.from) || !exists(now.to)) continue;
        this.#disconnect(connector);
        this.#connect(connector, now);
      }
    }
  }

  /**
   * A block the thread removed, as it was before the thread first changed each part: the
   * thread may have taken it out of its frame, or edited its text, before removing it.
   */
  #readdOf(
    id: string,
    parts: ReadonlyMap<Aspect, Claim>,
    removedAfter: number,
    before: HistoryBlock,
  ): Readd {
    let fields = before;
    let written = this.#writtenAt(id, removedAfter);
    for (const [aspect, claim] of parts) {
      const earlier = this.#index.fieldsAt(id, claim.from);
      if (claim.spoiled || claim.from >= removedAfter || earlier === null) continue;
      if (aspect === "text") {
        written = this.#writtenBack(id, claim, removedAfter)?.written ?? written;
      } else if (aspect !== "exists") fields = withPart(fields, earlier, aspect);
    }
    return { fields, ...written, from: removedAfter };
  }

  /**
   * Block `id`'s text as it goes back from how it was after change `end`: as it was before the thread's
   * claim, with what someone else did to its formatting since and as its type takes it now, or null
   * when it stays as it is.
   */
  #writtenBack(id: string, claim: Claim, end: number): WrittenBack | null {
    const before = this.#writtenAt(id, claim.from);
    const [was, now] = [claim.from, end].map((point) => this.#index.fieldsAt(id, point)?.kind);
    if (claim.reformatted !== true && was === now) return { written: before, kept: false };
    const definition = blockDefinition(now);
    if (definition === undefined) return null;
    const [wrote, held] = [claim.last, end].map((point) => this.#writtenAt(id, point));
    if (wrote === undefined || held === undefined) return null;
    return writtenBack(before, wrote, held, definition.fields.richText);
  }

  /**
   * Block `id`'s text and how it is formatted after change `point`.
   */
  #writtenAt(id: string, point: number): WrittenText {
    return { text: this.#index.textAt(id, point), format: this.#index.formatAt(id, point) };
  }

  /**
   * Puts back each other part of a block the thread changed, where nobody changed that part
   * since. A block the thread removed and added back as the same kind gets every part back
   * from before; a block the thread added that another writer took up is left whole.
   */
  #decideParts(id: string, parts: ReadonlyMap<Aspect, Claim>): void {
    if (this.#removes.has(id) || this.#readds.has(id) || this.#picturesLeftOut.has(id)) return;
    const whole = parts.get("exists");
    if (whole !== undefined && this.#index.fieldsAt(id, whole.from) === null) return;
    // Which parts to look at: all of them from before a same-kind swap, else each one claimed.
    // Then each part that differs is put back, or kept when it was spoiled or cannot go back.
    const claimed: (readonly [Aspect, Claim])[] = whole !== undefined && !whole.spoiled
      ? PARTS.map((aspect) => [aspect, whole] as const)
      : [...parts].filter(([aspect]) => aspect !== "exists");
    const now = this.#index.fieldsAt(id, this.#last);
    // A block locked in place refuses every change. The thread's own lock is undone first; one
    // a person put on since is theirs, so the parts it guards stay.
    const lock = parts.get("locked");
    const lockIsOurs = lock !== undefined && !lock.spoiled;
    const guarded = now !== null && now.locked && !lockIsOurs;
    if (now !== null && this.#leavesEmbed(id, claimed, now)) this.#leaving.add(id);
    let restored = false;
    let kept = false;
    for (const [aspect, claim] of inRunOrder(claimed)) {
      // The picture is decided first. One left out keeps the size and the alt text that go with it.
      const withPicture = aspect === "size" || aspect === "text";
      if (withPicture && this.#picturesLeftOut.has(id)) continue;
      const target = this.#index.fieldsAt(id, claim.from);
      if (now === null || target === null) {
        kept = true;
        continue;
      }
      const part = this.#decidePart(id, aspect, claim, target, now, guarded);
      restored ||= part.restored;
      kept ||= part.kept;
    }
    if (now !== null && lock !== undefined) {
      if (lockIsOurs && this.#lockBack(id, lock, now, restored)) restored = true;
      else if (!lockIsOurs) kept = true;
    }
    if (restored) this.#restored++;
    if (kept) this.#kept++;
  }

  /**
   * Puts part `aspect` of block `id` back to what it was in `target`, and answers whether it went back
   * and whether some of it stays: someone changed it since, the block is locked (`guarded`), its frame
   * can't hold it, or its type was switched to one that doesn't take it.
   */
  #decidePart(
    id: string,
    aspect: Aspect,
    claim: Claim,
    target: HistoryBlock,
    now: HistoryBlock,
    guarded: boolean,
  ): { readonly restored: boolean; readonly kept: boolean } {
    const { calls, kept } = aspect === "text"
      ? this.#textBack(id, claim)
      : { calls: this.#partCalls(id, aspect, claim.from, target, now), kept: false };
    if (calls.length === 0) return { restored: false, kept };
    if (
      claim.spoiled || guarded || !takesPart(now.kind, aspect, target) ||
      (aspect === "parent" && !this.#canHold(target.parent, id))
    ) return { restored: false, kept: true };
    if (
      (aspect === "picture" && !this.#pictureBack(id, target.image)) ||
      (aspect === "folded" && target.folded === true && !this.#leadsOn(id))
    ) return { restored: false, kept: false };
    if (aspect === "parent") this.#parents.set(id, target.parent);
    // A fold goes back after the connectors it follows, which the run draws last.
    if (aspect === "folded" && target.folded === true) this.#folds.push(id);
    else if (aspect === "size" && this.#leaving.has(id)) this.#resizes.push(...calls);
    else if (aspect === "layer") {
      const depth = this.#index.framesAbove(id, this.#last).length;
      this.#layerMoves.push({ depth, calls });
    } else this.#restores.push(...calls);
    return { restored: true, kept };
  }

  /**
   * True when the plan takes link card `id` out of its embed view: by its style or its address,
   * whichever of them goes back. One that someone else changed since stays, and the view with it.
   */
  #leavesEmbed(
    id: string,
    claimed: readonly (readonly [Aspect, Claim])[],
    now: HistoryBlock,
  ): boolean {
    const after = (part: Aspect): HistoryBlock => {
      const claim = claimed.find(([aspect]) => aspect === part)?.[1];
      if (claim === undefined || claim.spoiled) return now;
      return this.#index.fieldsAt(id, claim.from) ?? now;
    };
    return leavesEmbed({ style: after("style").style, href: after("link").href }, now);
  }

  /**
   * The commands that take the thread's part of block `id`'s text back, and whether some of it stays.
   */
  #textBack(id: string, claim: Claim): { readonly calls: CommandCall[]; readonly kept: boolean } {
    const now = this.#writtenAt(id, this.#last);
    const back = claim.spoiled ? null : this.#writtenBack(id, claim, this.#last);
    if (back !== null) return { calls: writtenCalls(id, now, back.written), kept: back.kept };
    // It stays whole, which leaves nothing of the thread's when it reads as it did before.
    const before = this.#writtenAt(id, claim.from);
    return { calls: [], kept: writtenCalls(id, now, before).length > 0 };
  }

  /**
   * Puts the thread's lock on block `id` back as it was before the thread first changed it:
   * unlocked first when the block is locked now and the plan changes it (`changed`) or it was
   * unlocked before, and locked again after when it was locked before. True when the block's
   * lock is not as it was.
   */
  #lockBack(id: string, lock: Claim, now: HistoryBlock, changed: boolean): boolean {
    const wasLocked = this.#index.fieldsAt(id, lock.from)?.locked === true;
    if (now.locked && (changed || !wasLocked)) this.#unlocks.add(id);
    if (wasLocked && changed) this.#relocks.add(id);
    else if (wasLocked && !now.locked) this.#onlyLocks.add(id);
    return wasLocked !== now.locked;
  }

  /**
   * The commands that turn `aspect` of block `id` from `now` back into `target`; none when it
   * already matches. Its text goes back on its own (`#textBack`).
   */
  #partCalls(
    id: string,
    aspect: Aspect,
    from: number,
    target: HistoryBlock,
    now: HistoryBlock,
  ): CommandCall[] {
    // One command per part, built only when the part differs.
    switch (aspect) {
      case "position":
        return target.x === now.x && target.y === now.y
          ? []
          : [{ command: "board.block.move", input: { id, x: target.x, y: target.y } }];
      case "size":
        return target.w === now.w && target.h === now.h
          ? []
          : [{ command: "board.block.resize", input: { id, w: target.w, h: target.h } }];
      case "title":
        return target.title === now.title
          ? []
          : [{ command: "board.block.rename", input: { id, title: target.title } }];
      case "collapsed":
        return target.collapsed === now.collapsed ? [] : [{
          command: target.collapsed ? "board.block.collapse" : "board.block.expand",
          input: { ids: [id] },
        }];
      case "parent":
        return target.parent === now.parent
          ? []
          : [{ command: "board.block.reparent", input: { id, parent: target.parent } }];
      case "style":
      case "rotation":
      case "link":
        return lookCalls(id, aspect, target, now);
      case "locked":
      case "exists":
      case "text":
        return [];
      default:
        return extraPartCalls(id, aspect, target, now, this.#names, from);
    }
  }

  /**
   * True when `parent` can hold block `id` once the plan has run: none, or a frame that will
   * exist and is not inside `id`.
   */
  #canHold(parent: string | null, id: string): boolean {
    if (parent === null) return true;
    if (!this.#existsAfter(parent)) return false;
    const kind = this.#readds.get(parent)?.fields.kind ?? this.#index.fieldsAt(parent, this.#last)
      ?.kind;
    if (!holdsBlocks(kind)) return false;
    // Walk up from the frame; meeting `id` would make a loop.
    let at: string | null = parent;
    for (let depth = 0; at !== null; depth++) {
      if (at === id || depth > MAX_FRAME_DEPTH) return false;
      at = this.#parentAfter(at);
    }
    return true;
  }

  /**
   * Block `id`'s frame once the plan has run, as far as the plan knows so far.
   */
  #parentAfter(id: string): string | null {
    const planned = this.#parents.get(id);
    if (planned !== undefined) return planned;
    const readd = this.#readds.get(id);
    if (readd !== undefined) return readd.fields.parent;
    return this.#index.fieldsAt(id, this.#last)?.parent ?? null;
  }

  /**
   * The commands adding back the blocks the thread removed, each frame before the blocks it
   * holds. A block whose frame will not exist comes back outside any frame.
   */
  #readdCalls(): CommandCall[] {
    const calls: CommandCall[] = [];
    const done = new Set<string>();
    const add = (id: string, readd: Readd, depth: number): void => {
      if (done.has(id)) return;
      done.add(id);
      let parent = readd.fields.parent;
      const frame = parent === null ? undefined : this.#readds.get(parent);
      if (parent !== null && frame !== undefined && depth < MAX_FRAME_DEPTH) {
        add(parent, frame, depth + 1);
      }
      if (parent !== null && !(done.has(parent) || this.#existsAfter(parent))) parent = null;
      if (parent !== null && !this.#canHold(parent, id)) parent = null;
      this.#parents.set(id, parent);
      calls.push(...this.#addBlockCalls(readd, parent));
      this.#noteFollowUps(readd);
    };
    for (const [id, readd] of this.#readds) add(id, readd, 0);
    return calls;
  }

  /**
   * The commands adding one block back with its text, the text in pieces a command takes, each with
   * its own marks and lines, and on its layer by the layer's name when the board can take it there.
   */
  #addBlockCalls(readd: Readd, parent: string | null): CommandCall[] {
    const { fields, text, format } = readd;
    const [head = ""] = textPieces(text);
    const layer = this.#layerOf(readd);
    const block = {
      ...addInput(fields, head, parent),
      ...sliceFormat(text, format, 0, head.length, true),
      ...(layer === null ? {} : { layer }),
    };
    return [
      { command: "board.block.add", input: { block } },
      ...writtenInserts(fields.id, readd, head.length),
    ];
  }

  /**
   * The name of the layer a block added back goes on, as the board names it at the end of the
   * history, or null for Default: also for a layer the board no longer has or that is locked,
   * which is then named among those left out, by its last name the history holds.
   */
  #layerOf(readd: Readd): string | null {
    const id = readd.fields.layer;
    if (id === undefined) return null;
    const layer = this.#index.layerAt(id, this.#last);
    if (layer !== null && !layer.locked) return layer.name;
    this.#layersLeftOut.add(layer?.name ?? this.#index.layerAt(id, readd.from)?.name ?? id);
    return null;
  }

  /**
   * Notes what a block added back needs besides its add: a fold, a lock, and each tag it carried
   * that the board still has, by its name at the end of the history; a tag the board no longer
   * has is named among those left out.
   */
  #noteFollowUps(readd: Readd): void {
    const { id, kind, tags, folded, locked } = readd.fields;
    if (folded === true && this.#leadsOn(id)) this.#folds.push(id);
    if (locked) this.#locks.push(id);
    this.#noteReactions(id, readd.fields.reactions);
    if (tags === undefined || blockDefinition(kind)?.fields.tags !== true) return;
    for (const tag of tags) {
      const now = this.#index.tagAt(tag, this.#last);
      if (now === null) {
        this.#tagsLeftOut.add(this.#index.tagAt(tag, readd.from)?.name ?? tag);
        continue;
      }
      const carriers = this.#tagged.get(tag);
      if (carriers === undefined) this.#tagged.set(tag, { name: now.name, ids: [id] });
      else carriers.ids.push(id);
    }
  }

  /**
   * Notes the reactions a block added back held (#894, ADR-0184). Those of the person who discards
   * go back with `board.block.react`, which the board stamps with that person; a reaction of
   * anyone else is left off and counted, since no one reacts on another's behalf.
   */
  #noteReactions(id: string, reactions: HistoryBlock["reactions"]): void {
    const self = this.#self;
    for (const reaction of reactions ?? []) {
      const own = self === null ? 0 : reaction.by.filter((by) => sameReactor(by, self)).length;
      // Each reactor holds one place under an emoji, so the person's is at most one call.
      const kept = own > 0 && this.#reacts.length < MAX_RESTORED_REACTIONS;
      if (kept) {
        this.#reacts.push({
          command: "board.block.react",
          input: { id, emoji: reaction.emoji, on: true },
        });
      }
      this.#reactionsLeftOut += reaction.by.length - (kept ? 1 : 0);
    }
  }

  /**
   * Takes off a connector the thread added, and puts back one it removed when the block at each
   * end will exist (a free end always does).
   */
  #decideConnector(id: string, claim: Claim): void {
    const before = this.#index.connectorFieldsAt(id, claim.from);
    const now = this.#index.connectorFieldsAt(id, this.#last);
    if (sameConnector(before, now)) return;
    if (claim.spoiled) {
      this.#kept++;
      return;
    }
    const exists = (end: ConnectorTarget) => typeof end !== "string" || this.#existsAfter(end);
    if (before !== null && !(exists(before.from) && exists(before.to))) {
      // An end that is a picture left out is told with the picture: nobody changed the connector.
      const leftOut = [before.from, before.to].some((end) =>
        typeof end === "string" && !exists(end) && this.#picturesLeftOut.has(end)
      );
      if (!leftOut) this.#kept++;
      return;
    }
    // A connector already gone with a removed end needs no command of its own, unless it comes
    // back under its own id: the board refuses an add of an id it holds as the run starts.
    const removed = (end: ConnectorTarget) => typeof end === "string" && this.#removes.has(end);
    const endsGone = now !== null && (removed(now.from) || removed(now.to));
    if (now !== null && (!endsGone || before !== null)) {
      this.#disconnect(id);
    }
    if (before !== null) this.#connect(id, before);
    this.#restored++;
    this.#connectorsRestored++;
  }
}
