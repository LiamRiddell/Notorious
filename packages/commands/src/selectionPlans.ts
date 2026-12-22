/**
 * @module
 * What the selection commands select (#50, ADR-0101): one plan for the person's selection, which
 * the page runs on its own screen, and an agent's, which the board actor runs and sends out as
 * the agent's presence. A plan reads the board through a `SelectionSource` and the selection as
 * it stands, and answers the new selection with the ids it left out. It never changes the board.
 *
 * The rules every runner shares: an id the board does not have, or a block a frame hides
 * (ADR-0090), is left out and reported; an id named twice counts once; Select all leaves out what
 * is locked in place (#136) as well, as the pointer's marquee does.
 *
 * The board's own reading is `boardSelectionSource`; the page and the story harness give one read
 * from the canvas's blocks.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["ids, scope"] --> PLAN["Selection plan"]
 *   CURRENT["The selection now"] --> PLAN
 *   SOURCE["SelectionSource: the board"] --> PLAN
 *   PLAN --> NEW["The new selection"]
 *   PLAN --> DROPPED["Ids left out, reported"]
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import type { BlockKind } from "@notorious/protocol";
import type { Block, Board, Connector } from "@notorious/model";
import {
  type AreaMode,
  type AreaRect,
  areaTakes,
  BLOCK_KINDS,
  blockDefinition,
  hidesContents,
  holds,
  isMeasurable,
  LassoLoop,
  type LassoPoint,
} from "@notorious/model/blocks";
import { DEFAULT_LAYER_ID } from "@notorious/protocol";
import { CommandError } from "./registry.ts";
import { blockFill, blockVariant } from "./selectionSimilar.ts";

/**
 * The kind a connector has in a selection, beside the block kinds.
 */
export const CONNECTOR_KIND = "connector";

/**
 * One thing a selection can hold: a block, or a connector.
 */
export interface SelectionItem {
  readonly id: string;
  /**
   * A block's kind, which may be one this build does not know, or `connector`.
   */
  readonly kind: string;
  /**
   * Locked in place (#136), or on a locked layer (ADR-0134): Select all leaves it out. Never true
   * for a connector.
   */
  readonly locked: boolean;
  /**
   * Hidden by a frame that hides its contents or on a hidden layer (ADR-0134), or a connector
   * touching only such blocks: nothing selects it.
   */
  readonly concealed: boolean;
  /**
   * The blocks a connector's ends attach to; empty for a block.
   */
  readonly ends: readonly string[];
  /**
   * A block's fill as drawn, for Select similar (#61): the fill it sets or its kind's default.
   * Left out for a kind that takes no fill, for a connector, and by a source that does not know.
   */
  readonly fill?: string;
  /**
   * What makes a block of its kind a different thing, for Select similar (#1310): a stamp's stamp.
   * Left out for every other kind, for a connector, and by a source that does not know.
   */
  readonly variant?: string;
  /**
   * Where a block sits (#190): its box, the frame holding it and its stacking key. Left out for
   * a connector, and by a source that does not know it; the steps between blocks pass over an
   * item without one.
   */
  readonly place?: SelectionPlace;
  /**
   * The ids of the board's tags a block carries (ADR-0123); left out for none and by a source that
   * does not know them.
   */
  readonly tags?: readonly string[];
}

/**
 * Where a block sits, as the steps between blocks read it (#190).
 */
export interface SelectionPlace {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /**
   * The frame holding the block, or null at the top of the board.
   */
  readonly parent: string | null;
  /**
   * The block's stacking key: a tie between two blocks with the same box goes to the lower.
   */
  readonly z: string;
}

/**
 * A board as a selection plan reads it.
 */
export interface SelectionSource {
  /**
   * The block or connector `id`, or undefined when the board has neither.
   */
  item(id: string): SelectionItem | undefined;
  /**
   * Every block, then every connector, in the board's order.
   */
  items(): Iterable<SelectionItem>;
  /**
   * The connectors with an end on block `id`, read from an index of ends rather than from every
   * item, so the keyboard's walk along lines (#1830) answers as fast on 10,000 lines as on ten.
   * A source with none leaves it out and the walk reads every item.
   */
  linesAt?(id: string): Iterable<SelectionItem>;
  /**
   * The blocks a frame holds at any depth; empty for a block that holds nothing.
   */
  descendantsOf(id: string): readonly string[];
  /**
   * The blocks and connectors a rectangle on the board takes in `mode` (#162), leaving out what
   * is locked in place or hidden: the page reads them as its marquee would, the board from its
   * stored boxes.
   */
  area(rect: AreaRect, mode: AreaMode): readonly string[];
  /**
   * The blocks and connectors a lasso's loop holds whole (#169), leaving out what is locked in
   * place or hidden: the page reads them as its lasso would, the board from its stored boxes.
   */
  lasso(loop: LassoLoop): readonly string[];
}

/**
 * What a selection command selects.
 */
export interface SelectionPlan {
  /**
   * The new selection, blocks and connectors, each once, in the order they were selected.
   */
  readonly selection: readonly string[];
  /**
   * The ids the input named that the board does not have or a frame hides, each once.
   */
  readonly dropped: readonly string[];
  /**
   * What to tell the person or the agent about it, or null when the selection says enough.
   */
  readonly note: string | null;
  /**
   * For the commands that bring people to an agent's view (#184): what to ask of the board, which
   * checks it and sets or clears the agent's `bring`. `sessions` null means every person.
   */
  readonly bring?: {
    readonly release: boolean;
    readonly sessions: readonly string[] | null;
  };
  /**
   * For the commands that run a dot vote (#1010, ADR-0243): what to ask of the board's vote, which
   * the board's actor carries out against the vote it holds. Left out by every other command.
   */
  readonly vote?: VoteRequest;
}

/**
 * What a vote command asks of the board's open vote: start one in a scope with a number of dots
 * for kinds of block, put a dot on a block or take one back, end it (the counts reach the blocks)
 * or cancel it (they do not).
 */
export type VoteRequest =
  | {
    readonly action: "start";
    readonly dots: number;
    readonly scope: string;
    readonly kinds: readonly BlockKind[];
  }
  | { readonly action: "place" | "take"; readonly block: string }
  | { readonly action: "end" | "cancel" };

/**
 * Whether a block kind holds other blocks (a frame).
 */
export function isFraming(kind: string): boolean {
  return blockDefinition(kind)?.fields.framing === true;
}

/**
 * The ids of `ids` the board has and shows, each once, and the rest, each once.
 */
export function selectable(
  source: SelectionSource,
  ids: readonly string[],
): { readonly kept: readonly string[]; readonly dropped: readonly string[] } {
  const kept = new Set<string>();
  const dropped = new Set<string>();
  for (const id of ids) {
    const item = source.item(id);
    if (item === undefined || item.concealed) dropped.add(id);
    else kept.add(id);
  }
  return { kept: [...kept], dropped: [...dropped] };
}

/**
 * The selection as it stands, less what has left the board or been hidden since.
 */
export function standing(source: SelectionSource, current: readonly string[]): string[] {
  return [...selectable(source, current).kept];
}

/**
 * `board.selection.set`: exactly the ids the board has and shows.
 */
export function planSet(source: SelectionSource, ids: readonly string[]): SelectionPlan {
  const { kept, dropped } = selectable(source, ids);
  return { selection: kept, dropped, note: null };
}

/**
 * `board.selection.add`: the selection, then the ids not in it yet.
 */
export function planAdd(
  source: SelectionSource,
  current: readonly string[],
  ids: readonly string[],
): SelectionPlan {
  const { kept, dropped } = selectable(source, ids);
  const selection = new Set(standing(source, current));
  for (const id of kept) selection.add(id);
  return { selection: [...selection], dropped, note: null };
}

/**
 * `board.selection.remove`: the selection less the ids; an id the board does not have is
 * reported.
 */
export function planRemove(
  source: SelectionSource,
  current: readonly string[],
  ids: readonly string[],
): SelectionPlan {
  const removed = new Set(ids);
  const selection = standing(source, current).filter((id) => !removed.has(id));
  const dropped = [...removed].filter((id) => source.item(id) === undefined);
  return { selection, dropped, note: null };
}

/**
 * What a frame scope finds nothing in.
 */
export const EMPTY_SCOPE = "There is nothing in this frame to select";

/**
 * `board.selection.all` (#66, ADR-0217): with blocks selected that all sit directly in one
 * frame, that frame's direct children that are neither locked nor hidden, and the connectors
 * between them, unless they are all selected already; otherwise, or with `whole`, every block that
 * is neither locked nor hidden and every connector that is not hidden, so a second press takes in
 * the board. With `scope`, a frame, only the blocks it holds at any depth and the connectors whose
 * every block end is among them. A scope the board does not have, or one that is not a frame, is
 * refused naming it.
 */
export function planAll(
  source: SelectionSource,
  scope?: string,
  current: readonly string[] = [],
  whole = false,
): SelectionPlan {
  // No scope: a frame's own blocks first, unless they are all selected, then the whole board.
  if (scope === undefined) {
    const parent = whole ? undefined : parentOfAll(source, current);
    const inFrame = typeof parent === "string" ? childrenOf(source, parent) : [];
    const chosen = new Set(current);
    if (inFrame.length > 0 && !inFrame.every((id) => chosen.has(id))) {
      return { selection: inFrame, dropped: [], note: null };
    }
    const selection: string[] = [];
    for (const item of source.items()) {
      if (!item.locked && !item.concealed) selection.push(item.id);
    }
    return { selection, dropped: [], note: null };
  }
  const frame = source.item(scope);
  if (frame === undefined) throw new CommandError("missing", `scope: no frame ${scope}`);
  if (frame.kind === CONNECTOR_KIND || !isFraming(frame.kind)) {
    throw new CommandError("invalid", `scope: ${scope} is not a frame`);
  }
  const inside = new Set(source.descendantsOf(scope));
  const selection: string[] = [];
  for (const id of inside) {
    const item = source.item(id);
    if (item !== undefined && !item.locked && !item.concealed) selection.push(id);
  }
  for (const item of source.items()) {
    if (item.kind !== CONNECTOR_KIND || item.concealed || item.ends.length === 0) continue;
    if (item.ends.every((end) => inside.has(end))) selection.push(item.id);
  }
  return { selection, dropped: [], note: selection.length === 0 ? EMPTY_SCOPE : null };
}

/**
 * What Select inverse finds nothing to select in.
 */
export const NOTHING_ELSE = "Everything here is already selected";

/**
 * `board.selection.invert` (#66, ADR-0217): what the selection leaves out among its neighbors.
 * With blocks selected that all sit directly in one frame, or all at the top of the board, the
 * other blocks there that are neither locked nor hidden, and the connectors between those; with a
 * selection across frames, or none, every block and connector on the board that is selectable
 * and not selected.
 */
export function planInvert(source: SelectionSource, current: readonly string[]): SelectionPlan {
  const chosen = new Set(current);
  const parent = parentOfAll(source, current);
  if (parent === undefined) {
    const selection: string[] = [];
    for (const item of source.items()) {
      if (!item.locked && !item.concealed && !chosen.has(item.id)) selection.push(item.id);
    }
    return { selection, dropped: [], note: selection.length === 0 ? NOTHING_ELSE : null };
  }
  const selection = childrenOf(source, parent, chosen);
  return { selection, dropped: [], note: selection.length === 0 ? NOTHING_ELSE : null };
}

/**
 * The one place every selected block sits directly in: a frame's id, or null for the top of the
 * board; undefined for no block selected, blocks in two places, or a source that does not know
 * where blocks sit. Connectors in the selection are passed over.
 */
function parentOfAll(
  source: SelectionSource,
  current: readonly string[],
): string | null | undefined {
  let found: string | null | undefined;
  for (const id of current) {
    const item = source.item(id);
    if (item === undefined || item.kind === CONNECTOR_KIND) continue;
    const parent = item.place?.parent;
    if (parent === undefined) return undefined;
    if (found !== undefined && found !== parent) return undefined;
    found = parent;
  }
  return found;
}

/**
 * The blocks sitting directly in `parent` (a frame's id, or null for the top of the board) that
 * are neither locked nor hidden nor in `leave`, then the connectors not in `leave` whose every
 * block end is among those blocks.
 */
function childrenOf(
  source: SelectionSource,
  parent: string | null,
  leave: ReadonlySet<string> = new Set(),
): string[] {
  const blocks: string[] = [];
  const connectors: SelectionItem[] = [];
  for (const item of source.items()) {
    if (item.locked || item.concealed || leave.has(item.id)) continue;
    if (item.kind === CONNECTOR_KIND) connectors.push(item);
    else if (item.place?.parent === parent) blocks.push(item.id);
  }
  const taken = new Set(blocks);
  const lines = connectors.filter((line) =>
    line.ends.length > 0 && line.ends.every((end) => taken.has(end))
  );
  return [...blocks, ...lines.map((line) => line.id)];
}

/**
 * The block of an id, as a source reads it.
 */
type BlockLookup = (id: string) => Block | undefined;

/**
 * The board's hidden and locked layers by id (ADR-0134), read once for a source.
 */
interface LayerState {
  readonly hidden: ReadonlySet<string>;
  readonly locked: ReadonlySet<string>;
}

/**
 * The hidden and locked layers of `board`.
 */
function layerStateOf(board: Board): LayerState {
  const layers = board.layers();
  return {
    hidden: new Set(layers.filter((layer) => layer.hidden).map((layer) => layer.id)),
    locked: new Set(layers.filter((layer) => layer.locked).map((layer) => layer.id)),
  };
}

/**
 * Whether a block is out of sight and whether a layer locks it: hidden by a frame around it that
 * hides its contents, or on a hidden layer (ADR-0134), the layer its outermost holder names; locked
 * when that layer is. Read up its parents once, a loop walked once.
 */
function standingOf(
  block: BlockLookup,
  id: string,
  layers: LayerState,
): { readonly concealed: boolean; readonly locked: boolean } {
  const seen = new Set<string>([id]);
  let at = block(id);
  let concealed = false;
  while (at !== undefined && at.parent !== null && !seen.has(at.parent)) {
    seen.add(at.parent);
    const holder = block(at.parent);
    if (holder === undefined) break;
    if (hidesContents(holder)) concealed = true;
    at = holder;
  }
  const layer = at?.layer ?? DEFAULT_LAYER_ID;
  return { concealed: concealed || layers.hidden.has(layer), locked: layers.locked.has(layer) };
}

/**
 * Whether a block is out of sight: hidden by a frame around it or on a hidden layer.
 */
function hiddenByFrame(block: BlockLookup, id: string, layers: LayerState): boolean {
  return standingOf(block, id, layers).concealed;
}

/**
 * A block as a selection item.
 */
function blockItem(
  block: BlockLookup,
  id: string,
  layers: LayerState,
): SelectionItem | undefined {
  const found = block(id);
  if (found === undefined) return undefined;
  const standing = standingOf(block, id, layers);
  const concealed = standing.concealed;
  const { x, y, w, h, parent, z } = found;
  const fill = blockFill(found.kind, found.style);
  const variant = blockVariant(found.kind, found.style);
  return {
    id,
    kind: found.kind,
    // A block on a locked layer is taken as a locked one is (ADR-0134).
    locked: found.locked || standing.locked,
    concealed,
    ends: [],
    place: { x, y, w, h, parent, z },
    ...(found.tags === undefined ? {} : { tags: found.tags }),
    ...(fill === undefined ? {} : { fill }),
    ...(variant === undefined ? {} : { variant }),
  };
}

/**
 * A connector as a selection item: hidden when every block end is hidden.
 */
function connectorItem(
  block: BlockLookup,
  connector: Connector,
  layers: LayerState,
): SelectionItem {
  const ends = [connector.from, connector.to].filter((end) => typeof end === "string");
  return {
    id: connector.id,
    kind: CONNECTOR_KIND,
    locked: false,
    concealed: ends.length > 0 && ends.every((end) => hiddenByFrame(block, end, layers)),
    ends,
  };
}

/**
 * The board's own blocks and connectors as a selection plan reads them. Each block named is read
 * alone, so selecting a few blocks stays cheap on a large board; only Select all reads them all,
 * once.
 */
export function boardSelectionSource(board: Board): SelectionSource {
  const one: BlockLookup = (id) => board.block(id);
  const layers = layerStateOf(board);
  return {
    item: (id) => {
      const block = blockItem(one, id, layers);
      if (block !== undefined) return block;
      const connector = board.connector(id);
      return connector === undefined ? undefined : connectorItem(one, connector, layers);
    },
    // Select all reads every block once, then every connector.
    *items() {
      const blocks = board.blocks();
      const all: BlockLookup = (id) => blocks.get(id);
      for (const id of blocks.keys()) {
        const item = blockItem(all, id, layers);
        if (item !== undefined) yield item;
      }
      for (const connector of board.connectors().values()) {
        yield connectorItem(all, connector, layers);
      }
    },
    descendantsOf: (id) => board.descendantsOf([id]),
    area: (rect, mode) => boardArea(board, rect, mode, layers),
    lasso: (loop) => boardLasso(board, loop, layers),
  };
}

/**
 * What a rectangle takes on the board, from the stored boxes (#162): each block by its kind's
 * marquee rule in `mode`, never one locked in place or hidden by a frame; and each line whose
 * every end is inside, a free end by its point, an end on a block when the rectangle holds that
 * whole block, since the board does not know where a line meets its block's edge.
 */
function boardArea(board: Board, rect: AreaRect, mode: AreaMode, layers: LayerState): string[] {
  if (!isMeasurable(rect) || (rect.w === 0 && rect.h === 0)) return [];
  const blocks = board.blocks();
  const all: BlockLookup = (id) => blocks.get(id);
  const taken: string[] = [];
  for (const block of blocks.values()) {
    const rule = blockDefinition(block.kind)?.marquee;
    if (rule === undefined || blockItem(all, block.id, layers)?.locked !== false) continue;
    if (hiddenByFrame(all, block.id, layers)) continue;
    if (areaTakes(mode, rule, rect, block)) taken.push(block.id);
  }
  for (const connector of board.connectors().values()) {
    const ends = [connector.from, connector.to];
    const inside = ends.every((end) => {
      if (typeof end !== "string") return holds(rect, { ...end, w: 0, h: 0 });
      const block = blocks.get(end);
      return block !== undefined && !hiddenByFrame(all, end, layers) && holds(rect, block);
    });
    if (inside) taken.push(connector.id);
  }
  return taken;
}

/**
 * What a lasso's loop takes on the board, from the stored boxes (#169): each block the loop holds
 * whole, whatever its kind, never one locked in place or hidden by a frame; and each line whose
 * every end is inside, a free end by its point, an end on a block when the loop holds that whole
 * block, since the board does not know where a line meets its block's edge.
 */
function boardLasso(board: Board, loop: LassoLoop, layers: LayerState): string[] {
  const blocks = board.blocks();
  const all: BlockLookup = (id) => blocks.get(id);
  const taken: string[] = [];
  // Blocks first, each held whole and free to take; a kind this build does not know is passed over.
  for (const block of blocks.values()) {
    if (blockDefinition(block.kind) === undefined) continue;
    if (blockItem(all, block.id, layers)?.locked !== false) continue;
    if (hiddenByFrame(all, block.id, layers)) continue;
    if (loop.holds(block)) taken.push(block.id);
  }
  // Then the lines, by their ends, since the board does not route them.
  for (const connector of board.connectors().values()) {
    const inside = [connector.from, connector.to].every((end) => {
      if (typeof end !== "string") return loop.holdsPoint(end);
      const block = blocks.get(end);
      return block !== undefined && !hiddenByFrame(all, end, layers) && loop.holds(block);
    });
    if (inside) taken.push(connector.id);
  }
  return taken;
}

/**
 * The fewest and most board units an area command's rectangle may reach.
 */
const AREA_LIMIT = 1e9;

/**
 * What an area of no size says: nothing changed.
 */
export const EMPTY_AREA = "The area has no size, so the selection is as it was";

/**
 * `board.selection.area` (#162): what a rectangle takes in `mode`, the same set the pointer's
 * marquee takes for the same rectangle; with `add`, added to the selection. An area of no size
 * leaves the selection as it was, as a long press released without moving does.
 */
export function planArea(
  source: SelectionSource,
  current: readonly string[],
  rect: AreaRect,
  mode: AreaMode,
  add: boolean,
): SelectionPlan {
  const kept = standing(source, current);
  const finite = [rect.x, rect.y, rect.w, rect.h].every((value) => Math.abs(value) <= AREA_LIMIT);
  if (!finite || !isMeasurable(rect)) {
    throw new CommandError("invalid", "the area cannot be measured");
  }
  if (rect.w === 0 && rect.h === 0) return { selection: kept, dropped: [], note: EMPTY_AREA };
  const hits = source.area(rect, mode);
  const selection = add ? [...new Set([...kept, ...hits])] : [...new Set(hits)];
  return { selection, dropped: [], note: null };
}

/**
 * What a loop that holds nothing says: nothing changed.
 */
export const EMPTY_LASSO = "The loop has no area, so the selection is as it was";

/**
 * How a lasso's loop changes the selection: `replace` makes it what the loop holds, `add` adds
 * that (Shift), `remove` takes it away (Alt).
 */
export const LASSO_CHANGES = Object.freeze(["replace", "add", "remove"] as const);

/**
 * How a lasso's loop changes the selection.
 */
export type LassoChange = (typeof LASSO_CHANGES)[number];

/**
 * `board.selection.lasso` (#169): what a closed loop through `points` holds whole, the same set
 * the pointer's lasso takes for the same loop, as `change` says. A loop that holds nothing
 * (fewer than three points, or no width or height) leaves the selection as it was.
 */
export function planLasso(
  source: SelectionSource,
  current: readonly string[],
  points: readonly LassoPoint[],
  change: LassoChange,
): SelectionPlan {
  const kept = standing(source, current);
  const loop = LassoLoop.of(points);
  if (loop === undefined) return { selection: kept, dropped: [], note: EMPTY_LASSO };
  const hits = source.lasso(loop);
  if (change === "remove") {
    const away = new Set(hits);
    return { selection: kept.filter((id) => !away.has(id)), dropped: [], note: null };
  }
  const selection = change === "add" ? [...new Set([...kept, ...hits])] : [...new Set(hits)];
  return { selection, dropped: [], note: null };
}

/**
 * What a line between blocks is called in counts and messages.
 */
export const CONNECTOR_NOUN = Object.freeze({ bare: "line", plural: "lines" });

/**
 * Every kind a selection can be filtered down to: each block kind, then connectors.
 */
export const FILTER_KINDS = Object.freeze([...BLOCK_KINDS, CONNECTOR_KIND] as const);

/**
 * A kind a selection can be filtered down to.
 */
export type FilterKind = (typeof FILTER_KINDS)[number];

/**
 * The plural a count of a kind takes: "stickies", "lines", or "blocks" for a kind this build does
 * not know.
 */
export function pluralOf(kind: string): string {
  if (kind === CONNECTOR_KIND) return CONNECTOR_NOUN.plural;
  return blockDefinition(kind)?.noun.plural ?? "blocks";
}

/**
 * How many of a kind a selection holds.
 */
export interface KindCount {
  readonly kind: string;
  readonly count: number;
}

/**
 * How many of each kind `ids` holds, of the ids the board has and shows, in `countKinds`'s order.
 */
export function kindCounts(source: SelectionSource, ids: readonly string[]): KindCount[] {
  return countKinds(selectable(source, ids).kept.flatMap((id) => source.item(id)?.kind ?? []));
}

/**
 * How many times each kind comes in `kinds`: the block kinds in the order the protocol lists
 * them, a kind this build does not know after them, connectors last.
 */
export function countKinds(kinds: Iterable<string>): KindCount[] {
  const counts = new Map<string, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const rank = (kind: string): number => {
    if (kind === CONNECTOR_KIND) return FILTER_KINDS.length + 1;
    const at = BLOCK_KINDS.findIndex((listed) => listed === kind);
    return at < 0 ? FILTER_KINDS.length : at;
  };
  return [...counts].map(([kind, count]) => ({ kind, count }))
    .sort((one, other) => rank(one.kind) - rank(other.kind));
}

/**
 * `board.selection.filter`: the selected blocks and connectors of `kind`, in the order they were
 * selected. A kind the selection holds none of leaves the selection as it was and says so.
 */
export function planFilter(
  source: SelectionSource,
  current: readonly string[],
  keep: { readonly kind: string } | { readonly tag: string },
): SelectionPlan {
  const selection = standing(source, current);
  if ("tag" in keep) {
    const { tag } = keep;
    // A tag keeps the blocks carrying it (#231), whatever their kind.
    const tagged = selection.filter((id) => source.item(id)?.tags?.includes(tag) === true);
    if (tagged.length === 0) {
      return { selection, dropped: [], note: "Nothing in the selection carries that tag" };
    }
    return { selection: tagged, dropped: [], note: null };
  }
  const { kind } = keep;
  const kept = selection.filter((id) => source.item(id)?.kind === kind);
  if (kept.length === 0) {
    return { selection, dropped: [], note: `There are no ${pluralOf(kind)} in the selection` };
  }
  return { selection: kept, dropped: [], note: null };
}
