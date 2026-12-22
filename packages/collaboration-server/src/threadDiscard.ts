/**
 * @module
 * Works out how to take one thread's work back off a board (core step 19, #350; ADR-0055),
 * from the board's history as a replay index holds it. The answer is a list of board commands
 * that, run as one change by the person who asked, puts back what the thread changed while
 * keeping everyone else's work.
 *
 * Each block is taken in parts that a writer changes on their own: whether it exists, where
 * it is, its size, its title, whether it is collapsed, its frame and its text. A connector is
 * one part. For each part the thread changed, the plan remembers what it was just before the
 * thread first changed it, and that part goes back to that value, unless another writer has
 * changed the same part since, in which case it stays as it is and is counted as kept. So a
 * note the thread moved goes back where it was, but a note the thread moved and a person moved
 * again stays where the person put it. A block the thread added is removed only when nobody
 * else has touched it, connected to it or put a block in it since.
 *
 * A block the thread removed comes back with every field it had (#834): `board.block.add` takes
 * its style, turn, link, board link target, frame options, points, picture and layer, the layer by
 * its name at the end of the history; its fold and lock follow in the same run. A tag is put on by
 * name only on a block the board already has, so a block's tags go back in a further run, with
 * the locks after them, since a locked block refuses a tag. A tag the board no longer has, and a
 * layer it no longer has or that is locked (no block can be put on it), is left out, the block
 * coming back without that tag or on Default, and named in the plan.
 *
 * ```mermaid
 * flowchart LR
 *   INDEX["Replay index<br/>every change in order"] --> CLAIMS["The parts the thread changed,<br/>each with its value before"]
 *   INDEX -->|"another writer changed a part since"| KEPT["Kept as it is"]
 *   CLAIMS --> PLAN["Commands: disconnect, remove,<br/>add back, restore fields, connect"]
 * ```
 *
 * Every command in the plan is checked against the board as it is at the end of the history,
 * so the run is refused only when the board changes between the plan and the run.
 */
import {
  blockDefinition,
  type HistoryBlock,
  type HistoryConnector,
  holdsBlocks,
} from "@notorious/model";
import {
  type CommandCall,
  type ConnectorTarget,
  MAX_BOARD_TAGS,
  MAX_LAYERS,
  MAX_OPERATION_TEXT,
  type Reactor,
  sameAnchor,
  sameConnectorStyle,
  sameLabels,
  sameReactor,
  sameTarget,
  sameWaypoints,
} from "@notorious/protocol";
import { lookCalls, stylePatch } from "./discardLooks.ts";
import type { ChangeTouched, ReplayIndex } from "./replayIndex.ts";
import { spliceBetween } from "./replayTracks.ts";

/**
 * The parts of a block a writer changes on their own, each put back on its own.
 */
type Aspect =
  | "exists"
  | "position"
  | "size"
  | "title"
  | "collapsed"
  | "parent"
  | "text"
  | "style"
  | "rotation"
  | "link"
  | "locked";

/**
 * Every part of a block but whether it exists.
 */
const PARTS: readonly Aspect[] = [
  "position",
  "size",
  "title",
  "collapsed",
  "parent",
  "text",
  "style",
  "rotation",
  "link",
];

/**
 * The deepest chain of frames followed when checking that a restored frame makes no loop, as
 * the board does.
 */
const MAX_FRAME_DEPTH = 64;

/**
 * The most blocks one follow-up command names (a fold, a lock or a tag): 20, so a discard's run
 * of MAX_OPERATIONS commands makes at most 10,000 edits, well within the MAX_RUN_OPERATIONS a run
 * makes (ADR-0180).
 */
export const FOLLOW_UP_BLOCKS = 20;

/**
 * A part the thread changed: the point just before it first changed it, and whether another
 * writer has changed the same part since.
 */
interface Claim {
  readonly from: number;
  spoiled: boolean;
}

/**
 * How to take a thread's work back off one board.
 */
export interface DiscardPlan {
  /**
   * The commands to run, in order, as one change.
   */
  readonly calls: readonly CommandCall[];
  /**
   * The commands to run once `calls` ran, as a further change: the tags of the blocks `calls`
   * adds back, which a tag is put on only once the block is there, then those blocks' locks, then
   * the locks of the blocks `calls` unlocked to change them. Empty when none of these is needed.
   */
  readonly afterwards: readonly CommandCall[];
  /**
   * How many of the board's changes belong to the thread.
   */
  readonly changes: number;
  /**
   * How many blocks and connectors the plan puts back.
   */
  readonly restored: number;
  /**
   * How many of the `restored` are connectors, the rest being blocks.
   */
  readonly connectorsRestored: number;
  /**
   * How many blocks and connectors the thread changed that stay as they are, because another
   * writer changed them since or what they were is gone.
   */
  readonly kept: number;
  /**
   * The names of the tags blocks added back carried that they come back without, because the
   * board no longer has them, in name order.
   */
  readonly tagsLeftOut: readonly string[];
  /**
   * The names of the layers blocks added back were on that they come back without, on Default,
   * because the board no longer has them or they are locked, in name order.
   */
  readonly layersLeftOut: readonly string[];
  /**
   * How many reactions of other people on the blocks added back are not put back (#894,
   * ADR-0184), counting each reactor under each emoji, or all of them past
   * MAX_RESTORED_REACTIONS. A reaction is its reactor's own, so only the reactions of the one who
   * discards go back, as that person's.
   */
  readonly reactionsLeftOut: number;
}

/**
 * The most reactions of the person who discards a plan puts back, so a thread that removed
 * thousands of reacted blocks still fits the calls a plan may hold. The rest are counted among
 * those left out.
 */
export const MAX_RESTORED_REACTIONS = 1_000;

/**
 * The parts of each block and each connector the thread changed.
 */
export class Claims {
  readonly blocks = new Map<string, Map<Aspect, Claim>>();
  readonly connectors = new Map<string, Claim>();

  /**
   * Records that the thread changed `aspect` of block `id` after `from`, unless it already had.
   */
  claimBlock(id: string, aspect: Aspect, from: number): void {
    let parts = this.blocks.get(id);
    if (parts === undefined) this.blocks.set(id, parts = new Map());
    if (!parts.has(aspect)) parts.set(aspect, { from, spoiled: false });
  }

  /**
   * Records that the thread changed connector `id` after `from`, unless it already had.
   */
  claimConnector(id: string, from: number): void {
    if (!this.connectors.has(id)) this.connectors.set(id, { from, spoiled: false });
  }

  /**
   * Marks the thread's claim on `aspect` of block `id`, if any, as changed by another writer.
   */
  spoilBlock(id: string, aspect: Aspect): void {
    const claim = this.blocks.get(id)?.get(aspect);
    if (claim !== undefined) claim.spoiled = true;
  }

  /**
   * Marks the thread's claim on connector `id`, if any, as changed by another writer.
   */
  spoilConnector(id: string): void {
    const claim = this.connectors.get(id);
    if (claim !== undefined) claim.spoiled = true;
  }
}

/**
 * The parts of block `id` that change `point` changed, found by comparing the block before and
 * after it, so a write of the same value changes nothing.
 */
function aspectsChanged(index: ReplayIndex, id: string, point: number): Aspect[] {
  const before = index.fieldsAt(id, point - 1);
  const after = index.fieldsAt(id, point);
  if (before === null && after === null) return [];
  if (before === null || after === null || before.kind !== after.kind) return ["exists"];
  const aspects: Aspect[] = [];
  if (before.x !== after.x || before.y !== after.y) aspects.push("position");
  if (before.w !== after.w || before.h !== after.h) aspects.push("size");
  if (before.title !== after.title) aspects.push("title");
  if (before.collapsed !== after.collapsed) aspects.push("collapsed");
  if (before.parent !== after.parent) aspects.push("parent");
  if (stylePatch(after.style, before.style) !== null) aspects.push("style");
  if ((before.rotation ?? 0) !== (after.rotation ?? 0)) aspects.push("rotation");
  if ((before.href ?? null) !== (after.href ?? null)) aspects.push("link");
  if (before.locked !== after.locked) aspects.push("locked");
  if (
    index.textEditedBetween(id, point - 1, point) &&
    index.textAt(id, point - 1) !== index.textAt(id, point)
  ) aspects.push("text");
  return aspects;
}

/**
 * True when two connectors, or their absence, are the same.
 */
function sameConnector(left: HistoryConnector | null, right: HistoryConnector | null): boolean {
  if (left === null || right === null) return left === right;
  return sameTarget(left.from, right.from) && sameTarget(left.to, right.to) &&
    left.label === right.label && sameLabels(left.labels, right.labels) &&
    sameWaypoints(left.waypoints, right.waypoints) &&
    sameAnchor(left.fromAnchor, right.fromAnchor) && sameAnchor(left.toAnchor, right.toAnchor) &&
    sameConnectorStyle(left.style, right.style);
}

/**
 * Notes what change `point` did to block `id`. The thread's change claims each part it
 * changed; another writer's change spoils the thread's claims on the same parts, and any
 * change by another writer to a block the thread added, or putting a block in a frame the
 * thread added, keeps that block.
 */
function noteBlock(
  index: ReplayIndex,
  claims: Claims,
  id: string,
  point: number,
  ours: boolean,
): void {
  const aspects = aspectsChanged(index, id, point);
  for (const aspect of aspects) {
    if (ours) claims.claimBlock(id, aspect, point - 1);
    else claims.spoilBlock(id, aspect);
  }
  if (ours || aspects.length === 0) return;
  claims.spoilBlock(id, "exists");
  const parent = index.fieldsAt(id, point)?.parent ?? null;
  if (parent !== null) claims.spoilBlock(parent, "exists");
}

/**
 * Notes what change `point` did to connector `id`. Another writer connecting to a block the
 * thread added keeps that block.
 */
function noteConnector(
  index: ReplayIndex,
  claims: Claims,
  id: string,
  point: number,
  ours: boolean,
): void {
  const after = index.connectorFieldsAt(id, point);
  if (sameConnector(index.connectorFieldsAt(id, point - 1), after)) return;
  if (ours) {
    claims.claimConnector(id, point - 1);
    return;
  }
  claims.spoilConnector(id);
  if (after === null) return;
  for (const end of [after.from, after.to]) {
    if (typeof end === "string") claims.spoilBlock(end, "exists");
  }
}

/**
 * `text` cut into pieces a text command takes: each at most MAX_OPERATION_TEXT UTF-16 code
 * units, never splitting a surrogate pair. Empty text has no pieces.
 */
export function textPieces(text: string): string[] {
  const pieces: string[] = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(text.length, offset + MAX_OPERATION_TEXT);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    pieces.push(text.slice(offset, end));
    offset = end;
  }
  return pieces;
}

/**
 * The commands that turn block `id`'s text from `now` into `target`: one delete of what
 * differs, then inserts of what should be there, positions in UTF-16 code units.
 */
export function textCalls(id: string, now: string, target: string): CommandCall[] {
  const splice = spliceBetween(now, target);
  const calls: CommandCall[] = [];
  if (splice.remove > 0) {
    calls.push({
      command: "board.text.delete",
      input: { id, at: splice.at, length: splice.remove },
    });
  }
  let at = splice.at;
  for (const text of textPieces(splice.insert)) {
    calls.push({ command: "board.text.insert", input: { id, at, text } });
    at += text.length;
  }
  return calls;
}

/**
 * The fields of `block` that make up `aspect`.
 */
function pick(block: HistoryBlock, aspect: Aspect): Partial<HistoryBlock> {
  // Each part names the fields a writer changes together.
  switch (aspect) {
    case "position":
      return { x: block.x, y: block.y };
    case "size":
      return { w: block.w, h: block.h };
    case "title":
      return { title: block.title };
    case "collapsed":
      return { collapsed: block.collapsed };
    case "parent":
      return { parent: block.parent };
    case "style":
      return { style: block.style };
    case "rotation":
    case "link":
    case "locked":
    case "text":
    case "exists":
      return {};
  }
}

/**
 * `fields` with the one part `aspect` taken from `earlier`. A rotation or a link `earlier` did
 * not have is taken off, which a plain spread of the fields could not do.
 */
function withPart(fields: HistoryBlock, earlier: HistoryBlock, aspect: Aspect): HistoryBlock {
  if (aspect === "rotation") {
    const { rotation: _rotation, ...rest } = fields;
    return earlier.rotation === undefined ? rest : { ...rest, rotation: earlier.rotation };
  }
  if (aspect === "link") {
    const { href: _href, ...rest } = fields;
    return earlier.href === undefined ? rest : { ...rest, href: earlier.href };
  }
  return { ...fields, ...pick(earlier, aspect) };
}

/**
 * Works out how to take thread `thread`'s work back off the board `index` holds. A thread
 * with no changes on the board gets an empty plan.
 */
export function planDiscard(
  index: ReplayIndex,
  thread: string,
  self: Reactor | null = null,
): DiscardPlan {
  // A thread's discard answers the plan alone: its groups are for an undo by author.
  const { groups: _groups, ...plan } = planChangesBy(
    index,
    -1,
    (change) => change.thread === thread,
    self,
  );
  return plan;
}

/**
 * Works out how to take back the work of whoever `ours` picks out among the changes after change
 * `after` (-1 for all of them), keeping every part another writer changed since (ADR-0055, and
 * ADR-0245 for one author's changes since a time). `changes` counts the changes `ours` picked.
 */
export function planChangesBy(
  index: ReplayIndex,
  after: number,
  ours: (change: ChangeTouched) => boolean,
  self: Reactor | null = null,
): ChangesByPlan {
  const claims = new Claims();
  let changes = 0;
  const grouped = new Map<string, Set<string>>();
  for (let point = after + 1; point < index.length; point++) {
    const change = index.changeAt(point);
    if (change === null) continue;
    const mine = ours(change);
    if (mine) changes++;
    if (mine && change.group !== null) {
      const blocks = grouped.get(change.group) ?? new Set<string>();
      for (const id of change.blocks) blocks.add(id);
      grouped.set(change.group, blocks);
    }
    for (const id of change.blocks) noteBlock(index, claims, id, point, mine);
    for (const id of change.connectors) noteConnector(index, claims, id, point, mine);
  }
  return { ...planClaims(index, claims, self, changes), groups: takenGroups(claims, grouped) };
}

/**
 * A plan of `planChangesBy`: the commands, and the groups of the chosen changes that the plan
 * takes back whole (ADR-0404 section 5), so a command that wrote a content document with its
 * board half has its content stepped back with the board.
 */
export interface ChangesByPlan extends DiscardPlan {
  readonly groups: readonly string[];
}

/**
 * The groups whose every touched block the plan puts back to before the group made it: a block
 * the group added, with no other writer's change to it since (its `exists` claim unspoiled). A
 * group that touched a block the plan keeps, or that changed only a part of a block that stays,
 * is left out, so a document is never stepped back under a block that stays. A group that touched
 * no block (a connector only) is left out too: only a block carries a content document.
 */
function takenGroups(
  claims: Claims,
  grouped: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const groups: string[] = [];
  for (const [group, blocks] of grouped) {
    if (blocks.size === 0) continue;
    let taken = true;
    for (const id of blocks) {
      const claim = claims.blocks.get(id)?.get("exists");
      if (claim === undefined || claim.spoiled) taken = false;
    }
    if (taken) groups.push(group);
  }
  return groups;
}

/**
 * Turns decided `claims` into the commands that put every claimed part back, checked against the
 * board at the end of `index`'s history. Taking a thread back and restoring a board to a point
 * (ADR-0244) both end here.
 */
export function planClaims(
  index: ReplayIndex,
  claims: Claims,
  self: Reactor | null,
  changes: number,
): DiscardPlan {
  return new PlanWriter(index, claims, self).write(changes);
}

/**
 * A block to add back: its fields and text as they were before the thread removed it, and the
 * point it is taken from, just before the thread first changed it.
 */
interface Readd {
  readonly fields: HistoryBlock;
  readonly text: string;
  readonly from: number;
}

/**
 * What `board.block.add` takes to put a block back as it was (#834): every field of `fields` the
 * command takes, `text` (its text's first piece) and its frame `parent`. Its layer, its tags, its
 * fold and its lock are put back by the plan apart, since the board names a layer and a tag by a
 * name the history does not hold, and the command takes no fold and no lock.
 */
export function addInput(
  fields: HistoryBlock,
  text: string,
  parent: string | null,
): Record<string, unknown> {
  const { id, kind, x, y, w, h, title, collapsed, z } = fields;
  return {
    id,
    kind,
    x,
    y,
    w,
    h,
    title,
    text,
    collapsed,
    style: { ...fields.style },
    ...(parent === null ? {} : { parent }),
    // Back at its place in the stacking order; one that had no key goes on top (#187).
    ...(z === "" ? {} : { z }),
    ...(fields.target === undefined ? {} : { target: fields.target }),
    ...(fields.preset === undefined ? {} : { preset: fields.preset }),
    ...(fields.contentHidden === undefined ? {} : { contentHidden: fields.contentHidden }),
    ...(fields.clip === undefined ? {} : { clip: fields.clip }),
    ...(fields.rotation === undefined ? {} : { rotation: fields.rotation }),
    // A mirrored block comes back mirrored (ADR-0218).
    ...(fields.flipX === true ? { flipX: true } : {}),
    ...(fields.flipY === true ? { flipY: true } : {}),
    ...(fields.href === undefined ? {} : { href: fields.href }),
    // A frame comes back at its place in the order of frames (ADR-0205).
    ...(fields.frameOrder === undefined ? {} : { frameOrder: fields.frameOrder }),
    ...(fields.points === undefined ? {} : { points: [...fields.points] }),
    ...(fields.image === undefined ? {} : { image: { ...fields.image } }),
  };
}

/**
 * Commands `command` naming `ids`, at most FOLLOW_UP_BLOCKS a command, each with `extra`.
 */
export function idCalls(
  command: string,
  ids: readonly string[],
  extra: Readonly<Record<string, unknown>>,
): CommandCall[] {
  const calls: CommandCall[] = [];
  for (let start = 0; start < ids.length; start += FOLLOW_UP_BLOCKS) {
    calls.push({ command, input: { ...extra, ids: ids.slice(start, start + FOLLOW_UP_BLOCKS) } });
  }
  return calls;
}

/**
 * Turns the thread's claims into commands, checked against the board at the end of the
 * history.
 */
class PlanWriter {
  readonly #index: ReplayIndex;
  readonly #claims: Claims;
  readonly #last: number;
  readonly #disconnects: CommandCall[] = [];
  readonly #removes = new Set<string>();
  /**
   * The blocks the thread locked in place that the plan changes or removes, unlocked first
   * because a locked block refuses every change, and those it locks again once changed.
   */
  readonly #unlocks = new Set<string>();
  readonly #relocks = new Set<string>();
  readonly #readds = new Map<string, Readd>();
  readonly #restores: CommandCall[] = [];
  readonly #connects: CommandCall[] = [];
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
  readonly #locks: string[] = [];
  readonly #tagged = new Map<string, { readonly name: string; readonly ids: string[] }>();
  readonly #tagsLeftOut = new Set<string>();
  readonly #layersLeftOut = new Set<string>();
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

  constructor(index: ReplayIndex, claims: Claims, self: Reactor | null = null) {
    this.#index = index;
    this.#claims = claims;
    this.#self = self;
    this.#last = index.length - 1;
  }

  /**
   * Decides every claim, then answers the commands in the order the board accepts them:
   * connectors off, blocks off, blocks back (frames before what they hold), fields back, and
   * connectors back.
   */
  write(changes: number): DiscardPlan {
    // Existence is decided first, since the other parts and the connectors depend on it.
    for (const [id, parts] of this.#claims.blocks) this.#decideExistence(id, parts);
    for (const [id, parts] of this.#claims.blocks) this.#decideParts(id, parts);
    for (const [id, claim] of this.#claims.connectors) this.#decideConnector(id, claim);
    const readds = this.#readdCalls();
    const { run, afterwards } = this.#followUpCalls();
    const calls = [
      ...this.#disconnects,
      ...idCalls("board.block.unlock", [...this.#unlocks], {}),
      ...[...this.#removes].map((id) => ({ command: "board.block.remove", input: { id } })),
      ...readds,
      ...this.#restores,
      ...this.#connects,
      ...run,
    ];
    return {
      calls,
      // The locks go back in a further run: the board decides what a lock command does before
      // the run starts, and it still sees the block locked, so it would leave it as it is.
      afterwards: [...afterwards, ...idCalls("board.block.lock", [...this.#relocks], {})],
      changes,
      restored: this.#restored,
      connectorsRestored: this.#connectorsRestored,
      kept: this.#kept,
      tagsLeftOut: [...this.#tagsLeftOut].sort().slice(0, MAX_BOARD_TAGS),
      layersLeftOut: [...this.#layersLeftOut].sort().slice(0, MAX_LAYERS),
      reactionsLeftOut: this.#reactionsLeftOut,
    };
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
    this.#restored++;
    if (now !== null) this.#removes.add(id);
    // A block the thread locked refuses its removal until it is unlocked.
    if (now !== null && now.locked) this.#unlocks.add(id);
    if (before !== null) {
      this.#readds.set(id, this.#readdOf(id, parts, claim.from, before));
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
    let text = this.#index.textAt(id, removedAfter);
    for (const [aspect, claim] of parts) {
      const earlier = this.#index.fieldsAt(id, claim.from);
      if (claim.spoiled || claim.from >= removedAfter || earlier === null) continue;
      if (aspect === "text") text = this.#index.textAt(id, claim.from);
      else if (aspect !== "exists") fields = withPart(fields, earlier, aspect);
    }
    return { fields, text, from: removedAfter };
  }

  /**
   * Puts back each other part of a block the thread changed, where nobody changed that part
   * since. A block the thread removed and added back as the same kind gets every part back
   * from before; a block the thread added that another writer took up is left whole.
   */
  #decideParts(id: string, parts: ReadonlyMap<Aspect, Claim>): void {
    if (this.#removes.has(id) || this.#readds.has(id)) return;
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
    let restored = false;
    let kept = false;
    let changed = false;
    for (const [aspect, claim] of claimed) {
      const target = this.#index.fieldsAt(id, claim.from);
      if (now === null || target === null) {
        kept = true;
        continue;
      }
      const calls = this.#partCalls(id, aspect, claim.from, target, now);
      if (calls.length === 0) continue;
      if (
        claim.spoiled || guarded || (aspect === "parent" && !this.#canHold(target.parent, id))
      ) {
        kept = true;
        continue;
      }
      if (aspect === "parent") this.#parents.set(id, target.parent);
      this.#restores.push(...calls);
      restored = changed = true;
    }
    if (now !== null && lock !== undefined) {
      if (lockIsOurs && this.#lockBack(id, lock, now, changed)) restored = true;
      else if (!lockIsOurs) kept = true;
    }
    if (restored) this.#restored++;
    if (kept) this.#kept++;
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
    if (wasLocked && (!now.locked || changed)) this.#relocks.add(id);
    return wasLocked !== now.locked;
  }

  /**
   * The commands that turn `aspect` of block `id` from `now` back into `target`; none when it
   * already matches.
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
      case "text":
        return textCalls(id, this.#index.textAt(id, this.#last), this.#index.textAt(id, from));
      case "style":
      case "rotation":
      case "link":
        return lookCalls(id, aspect, target, now);
      case "locked":
      case "exists":
        return [];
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
   * The commands adding one block back with its text, the text in pieces a command takes, and
   * on its layer by the layer's name when the board can take it there.
   */
  #addBlockCalls(readd: Readd, parent: string | null): CommandCall[] {
    const { fields, text } = readd;
    const [head = "", ...rest] = textPieces(text);
    const layer = this.#layerOf(readd);
    const block = { ...addInput(fields, head, parent), ...(layer === null ? {} : { layer }) };
    const calls: CommandCall[] = [{ command: "board.block.add", input: { block } }];
    let at = head.length;
    for (const piece of rest) {
      calls.push({ command: "board.text.insert", input: { id: fields.id, at, text: piece } });
      at += piece.length;
    }
    return calls;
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
    if (folded === true) this.#folds.push(id);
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
      this.#kept++;
      return;
    }
    // A connector already gone with a removed end needs no command of its own.
    const removed = (end: ConnectorTarget) => typeof end === "string" && this.#removes.has(end);
    const endsGone = now !== null && (removed(now.from) || removed(now.to));
    if (now !== null && !endsGone) {
      this.#disconnects.push({ command: "board.connector.remove", input: { id } });
    }
    if (before !== null) {
      // Back at its place in the stacking order; one that had no key goes on top (#187).
      // One stored without a shape ran straight, and board.connector.add would make it elbowed.
      const { z, style, label: _label, labels, ...ends } = before;
      const input = {
        id,
        ...ends,
        ...(labels === undefined ? {} : { labels }),
        style: { shape: "straight", ...style },
        ...(z === "" ? {} : { z }),
      };
      this.#connects.push({ command: "board.connector.add", input });
    }
    this.#restored++;
    this.#connectorsRestored++;
  }
}
