/**
 * @module
 * What the page asks the core to do for each thing a person does on the board, as
 * registered commands (docs/architecture/mcp.md). Pure functions, so every edit the page can
 * make is tested without a page: the same command calls an agent would send.
 */
import type { GroupTurn, Point, Rect, Reshape, SceneBlock } from "@notorious/canvas";
import {
  type BlockDefinition,
  blockDefinition,
  type BlockKind,
  type BlockStyle,
  type ConnectorAnchor,
  type ConnectorEnd,
  type ConnectorTarget,
  declarationOf,
  type FramePreset,
  hidesContents,
  isGroupKind,
  MERMAID_STARTER,
  readStyle,
  type Size,
  type Waypoint,
} from "@notorious/model/blocks";
import { type ConnectorStyle, MAX_SIZE } from "@notorious/protocol";
import { check, dictionary, unknownValue } from "@notorious/validation";
import { type BlockLookup, type BlockSource, lookupFrom, lookupOf } from "./blockLookup.ts";
import {
  type FrameCapture,
  frameCapture,
  frameCaptureIn,
  type HeldBy,
  joinedCaptures,
} from "./frameCapture.ts";
import { freeSpot } from "./freeSpot.ts";

/**
 * One registered command and its input, as `board.run` carries it.
 */
export interface CommandCall {
  readonly command: string;
  readonly input: Readonly<Record<string, unknown>>;
}

/**
 * A command's input as a call carries it: a plain object of fields, each read later against
 * the command's own schema.
 */
const CALL_INPUT = dictionary(unknownValue(), { max: 256 });

/**
 * A value as a command call's input: its fields when it is a plain object, or no fields, which
 * the command's schema then refuses by name.
 */
export function callInput(value: unknown): Readonly<Record<string, unknown>> {
  const read = check(CALL_INPUT, value);
  return read.ok ? read.value : {};
}

/**
 * A new id for a block, a connector or a comment thread: a letter and twelve random letters and
 * digits.
 */
export function newItemId(prefix: "b" | "c" | "m", random: () => number = Math.random): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = prefix;
  for (let index = 0; index < 12; index++) id += alphabet[Math.floor(random() * alphabet.length)];
  return id;
}

/**
 * Whether a block holds other blocks: a frame. Read from its kind's definition.
 */
function contains(block: SceneBlock): boolean {
  return blockDefinition(block.kind)?.canContain === true;
}

/**
 * The frame a point lies in, innermost first, or null. A frame hiding its contents, or inside
 * one, takes nothing dropped on it (#128).
 */
export function frameAt(
  blocks: readonly SceneBlock[],
  point: Point,
  except?: string,
): string | null {
  return frameAmong(blocks.filter(contains), point, except, lookupOf(blocks).block);
}

/**
 * `frameAt` over a list of blocks or a lookup: a lookup reads only the frames (#1109).
 */
export function frameAtIn(source: BlockSource, point: Point, except?: string): string | null {
  const lookup = lookupFrom(source);
  return frameAmong(lookup.frames(), point, except, (id) => lookup.block(id));
}

/**
 * The innermost of `frames` a point lies in, or null; `blockOf` finds the frames around a frame
 * to see whether one hides its contents.
 */
function frameAmong(
  frames: readonly SceneBlock[],
  point: Point,
  except: string | undefined,
  blockOf: (id: string) => SceneBlock | undefined,
): string | null {
  let found: SceneBlock | null = null;
  const covering: SceneBlock[] = [];
  for (const block of frames) {
    if (block.id === except) continue;
    const inside = point.x >= block.x && point.x <= block.x + block.w && point.y >= block.y &&
      point.y <= block.y + block.h;
    if (inside) covering.push(block);
  }
  if (covering.length === 0) return null;
  const hidden = hiddenFrames(covering, blockOf);
  for (const block of covering) {
    if (hidden.has(block.id)) continue;
    // A smaller frame inside a larger one is the one the point is in.
    if (found === null || block.w * block.h < found.w * found.h) found = block;
  }
  return found?.id ?? null;
}

/**
 * The innermost frame holding all of `rect`, or null (#144): the frame a frame dropped or drawn
 * there nests in. Frames in `except` (the one being placed and what it holds) are left out, so a
 * frame never goes inside itself, and so are frames hiding their contents or inside one.
 */
export function frameHolding(
  blocks: readonly SceneBlock[],
  rect: Rect,
  except: ReadonlySet<string>,
): string | null {
  return frameHoldingAmong(blocks.filter(contains), rect, except, lookupOf(blocks).block);
}

/**
 * The innermost of `frames` holding all of `rect`, as `frameHolding` reads it.
 */
function frameHoldingAmong(
  frames: readonly SceneBlock[],
  rect: Rect,
  except: ReadonlySet<string>,
  blockOf: (id: string) => SceneBlock | undefined,
): string | null {
  const covering = frames.filter((block) =>
    !except.has(block.id) && rect.x >= block.x && rect.y >= block.y &&
    rect.x + rect.w <= block.x + block.w && rect.y + rect.h <= block.y + block.h
  );
  if (covering.length === 0) return null;
  const hidden = hiddenFrames(covering, blockOf);
  let found: SceneBlock | null = null;
  for (const block of covering) {
    if (hidden.has(block.id)) continue;
    if (found === null || block.w * block.h < found.w * found.h) found = block;
  }
  return found?.id ?? null;
}

/**
 * The blocks `id` holds at any depth, read from the blocks' frames; a loop is walked once.
 */
export function heldBy(blocks: readonly SceneBlock[], id: string): Set<string> {
  return new Set(lookupOf(blocks).held(id));
}

/**
 * The frames of `candidates` that hide their contents or sit, at any depth, inside a frame that
 * does; `blockOf` is asked only when a candidate sits in a frame.
 */
function hiddenFrames(
  candidates: readonly SceneBlock[],
  blockOf: (id: string) => SceneBlock | undefined,
): Set<string> {
  const hidden = new Set<string>();
  for (const frame of candidates) {
    if (hidesContents(frame)) {
      hidden.add(frame.id);
      continue;
    }
    if (frame.parent === null) continue;
    // Up through the frames around it; a loop is walked once.
    const seen = new Set([frame.id]);
    for (let at = blockOf(frame.parent); at !== undefined && !seen.has(at.id);) {
      if (hidesContents(at)) {
        hidden.add(frame.id);
        break;
      }
      seen.add(at.id);
      at = at.parent === null ? undefined : blockOf(at.parent);
    }
  }
  return hidden;
}

/**
 * Where a new block goes beside its point, beyond its kind's defaults: where the point falls
 * inside it from its top left corner (its middle when left out), the width an add tool's drag
 * drew, and the style it starts with (a text block drawn at a fixed width, #171).
 */
export interface AddPlacement {
  readonly origin?: Point;
  readonly width?: number;
  /**
   * The height an add tool's drag drew with the width: a shape's or a frame's box (#58).
   */
  readonly height?: number;
  readonly style?: BlockStyle;
  /**
   * The text a block starts with when its add tool's flyout choice gives one (a Mermaid diagram's
   * starter source, #1905); the kind's own starting text when left out.
   */
  readonly text?: string;
  /**
   * The preset a frame is made at (#86, ADR-0090), when a click with one chosen placed it.
   */
  readonly preset?: FramePreset;
  /**
   * For a frame, takes in the cards whose middle lies inside it (#110), leaving out those
   * `heldBy` names; a frame takes in nothing without it.
   */
  readonly capture?: { readonly heldBy: HeldBy };
  /**
   * A drawing's points (#167, ADR-0106), from the top left corner of the box `width` and `height`
   * give; only a kind drawn from points takes them.
   */
  readonly points?: readonly number[];
}

/**
 * How a gesture's edits treat frames (#110): `keepParents` (Ctrl or Cmd held at the release)
 * leaves every block in the frame it is in; `capture` lets a frame drawn, moved or resized take
 * in and let go of cards, leaving out the ones `heldBy` names. Without either, a moved card joins
 * the frame its middle lands in, as before.
 */
export interface FramingOptions {
  readonly keepParents?: boolean;
  readonly capture?: { readonly heldBy: HeldBy };
}

/**
 * A gesture's edits with what its frames took in, and what they left out.
 */
export interface FramedCalls extends FrameCapture {
  readonly calls: readonly CommandCall[];
}

/**
 * The size a new block is added at: its kind's own, with the width and the height an add tool's
 * drag drew in its place (#171, #58), each in whole board units and held to the kind's smallest
 * size and the board's largest (MAX_SIZE). A side that is not a number above 0 is the kind's own.
 */
export function placedSize(definition: BlockDefinition, placement: AddPlacement): Size {
  const side = (drawn: number | undefined, own: number, minimum: number) =>
    drawn !== undefined && Number.isFinite(drawn) && drawn > 0
      ? Math.min(MAX_SIZE, Math.max(minimum, Math.round(drawn)))
      : own;
  const { defaultSize, minimumSize } = definition;
  return {
    w: side(placement.width, defaultSize.w, minimumSize.w),
    h: side(placement.height, defaultSize.h, minimumSize.h),
  };
}

/**
 * The text a block added with `text` starts with: none for a frame, which holds blocks rather
 * than text of its own; a flowchart of two steps for a Mermaid diagram placed with none, which
 * shows what it is for (#1412); else `text`, when there is any.
 */
function addedText(
  definition: BlockDefinition,
  text: string,
): { readonly text?: string } {
  if (definition.layer !== "card") return {};
  if (text !== "") return { text };
  return definition.fields.diagram === true ? { text: MERMAID_STARTER } : {};
}

/**
 * The style a block is added with: the placement's, else its kind's `newStyle` (a frame's declared
 * white fill, visual pass V8, #3492), else none.
 */
function addedStyle(
  definition: BlockDefinition,
  style: BlockStyle | undefined,
): { readonly style?: BlockStyle } {
  if (style !== undefined) return { style };
  return definition.newStyle === undefined ? {} : { style: definition.newStyle };
}

/**
 * Where a card made with no press point goes (a key, a menu, an agent's command line): `point`
 * itself when no card is there, else the nearest spot whose box, with the gap `freeSpot` keeps
 * around it, meets no card, so a second sticky added from the keyboard never lands on the first
 * (#3979). Only cards stand in the way: a frame, a line or a drawing under the middle of the view
 * is no reason to move, and a kind that is not a card keeps `point`. The box is the one
 * `addBlock` makes: the kind's size, or the placement's, set from the placement's origin.
 */
export function clearOfCards(
  kind: BlockKind,
  point: Point,
  blocks: readonly SceneBlock[],
  placement: AddPlacement = {},
): Point {
  const definition = blockDefinition(kind);
  if (definition === undefined || definition.layer !== "card") return point;
  const size = placedSize(definition, placement);
  const origin = placement.origin ?? { x: size.w / 2, y: size.h / 2 };
  const cards = blocks.filter((block) => {
    return blockDefinition(block.kind)?.layer === "card";
  });
  // `freeSpot` works with centers: the point is moved to the box's center and back.
  const toCenter = { x: size.w / 2 - origin.x, y: size.h / 2 - origin.y };
  const center = freeSpot({ x: point.x + toCenter.x, y: point.y + toCenter.y }, size, cards);
  return { x: center.x - toCenter.x, y: center.y - toCenter.y };
}

/**
 * Adds a block of `kind` centered on `point` (or with `point` at the placement's origin), at
 * its kind's default size (or the placement's width and height) and with its kind's default title, inside
 * the frame there if there is one and it is a card, holding `text` when there is any, and
 * linking to `target` when its kind links to a board.
 */
export function addBlock(
  kind: BlockKind,
  point: Point,
  blocks: readonly SceneBlock[],
  id: string = newItemId("b"),
  text = "",
  target?: string,
  placement: AddPlacement = {},
): { readonly id: string; readonly calls: CommandCall[]; readonly capture?: FrameCapture } {
  const definition = blockDefinition(kind);
  if (definition === undefined) return { id, calls: [] };
  const size = placedSize(definition, placement);
  const origin = placement.origin ?? { x: size.w / 2, y: size.h / 2 };
  const card = definition.layer === "card";
  const left = Math.round(point.x - origin.x);
  const top = Math.round(point.y - origin.y);
  // A card joins the frame under its point; a frame drawn wholly inside a frame nests in it
  // (#144).
  const parent = card
    ? frameAt(blocks, point)
    : definition.canContain === true
    ? frameHolding(blocks, { x: left, y: top, w: size.w, h: size.h }, new Set([id]))
    : null;
  const titles = blocks.flatMap((block) => block.kind === definition.kind ? [block.title] : []);
  const block = {
    id,
    kind,
    x: left,
    y: top,
    w: size.w,
    h: size.h,
    ...(addedStyle(definition, placement.style)),
    ...(placement.preset === undefined || definition.fields.framing !== true
      ? {}
      : { preset: placement.preset }),
    title: definition.defaultTitle(titles),
    ...addedText(definition, text === "" ? placement.text ?? "" : text),
    ...(parent === null ? {} : { parent }),
    // A board link carries the board it points at (ADR-0072).
    ...(target === undefined || !definition.fields.target ? {} : { target }),
    ...(placement.points === undefined || definition.fields.points !== true
      ? {}
      : { points: [...placement.points] }),
  };
  // A table starts with its columns and rows, which `board.table.add` gives it (ADR-0331), made
  // as a dataset the table points at: its rows are read in pages and edited in the document
  // (#1668, ADR-0477).
  const add: CommandCall = definition.fields.table === true
    ? {
      command: "board.table.add",
      input: { id, x: left, y: top, dataset: true, ...(parent === null ? {} : { parent }) },
    }
    : { command: "board.block.add", input: { block } };
  // A frame drawn or placed over cards takes them in, in the same change (#110).
  if (placement.capture === undefined || card) return { id, calls: [add] };
  const capture = frameCapture(
    { id, kind, parent },
    { x: block.x, y: block.y, w: block.w, h: block.h },
    blocks,
    new Set(),
    placement.capture.heldBy,
  );
  return { id, calls: [add, ...capture.calls], capture };
}

/**
 * Moves blocks as one change. Each moved card whose frame stays where it is joins the
 * stationary frame its middle lands in, or leaves the one it left, as in the reference whiteboard;
 * a card moving with its frame stays in it, a member of a group stays in it, and a frame never
 * joins another.
 */
export function moveBlocks(
  requested: readonly { id: string; x: number; y: number }[],
  blocks: readonly SceneBlock[],
): CommandCall[] {
  return [...framedMove(requested, blocks).calls];
}

/**
 * Moves blocks as one change, as `moveBlocks` does, treating frames as `options` says: with
 * `keepParents` no block changes frame, and with `capture` each moved frame takes in the cards
 * whose middle it now covers (#110).
 */
export function framedMove(
  requested: readonly { id: string; x: number; y: number }[],
  source: BlockSource,
  options: FramingOptions = {},
): FramedCalls {
  // A block named twice lands where it was named last.
  const moves = [...new Map(requested.map((move) => [move.id, move])).values()];
  const calls: CommandCall[] = moves.map((move) => ({
    command: "board.block.move",
    input: { id: move.id, x: move.x, y: move.y },
  }));
  if (options.keepParents === true) return { ...joinedCaptures([]), calls };
  const lookup = lookupFrom(source);
  const moving = new Set(moves.map((move) => move.id));
  // Only frames that stay put can take cards in: one moving along keeps its own.
  const frames = lookup.frames().filter((block) => !moving.has(block.id));
  const stay = new Map(frames.map((frame) => [frame.id, frame]));
  for (const move of moves) {
    const block = lookup.block(move.id);
    if (block === undefined || (block.parent !== null && moving.has(block.parent))) continue;
    // A member moved on its own stays in its group, which sits where the group does (ADR-0126).
    if (block.parent !== null && isGroupKind(lookup.block(block.parent)?.kind)) continue;
    const parent = dropParent(block, move, { frames, blockOf: (id) => stay.get(id), lookup });
    if (parent !== undefined && parent !== block.parent) {
      calls.push({ command: "board.block.reparent", input: { id: block.id, parent } });
    }
  }
  if (options.capture === undefined) return { ...joinedCaptures([]), calls };
  // A frame moved on its own, not inside another moving frame, takes in what it now covers.
  const captures = moves.flatMap((move) => {
    const frame = lookup.block(move.id);
    if (frame === undefined || !contains(frame)) return [];
    if (frame.parent !== null && moving.has(frame.parent)) return [];
    const rect = { x: move.x, y: move.y, w: frame.w, h: frame.h };
    const heldBy = options.capture?.heldBy ?? (() => undefined);
    return [frameCaptureIn(frame, rect, lookup, moving, heldBy)];
  });
  const captured = joinedCaptures(captures);
  return { ...captured, calls: [...calls, ...captured.calls] };
}

/**
 * The frame a block moved on its own lands in, or undefined for a block no drop reparents: a
 * card joins the innermost frame under its middle (#110), and a frame nests in the innermost frame
 * holding all of it, or leaves for the board when none does (#144).
 */
function dropParent(
  block: SceneBlock,
  move: { readonly x: number; readonly y: number },
  among: {
    readonly frames: readonly SceneBlock[];
    readonly blockOf: (id: string) => SceneBlock | undefined;
    readonly lookup: BlockLookup;
  },
): string | null | undefined {
  const { frames, blockOf, lookup } = among;
  const layer = blockDefinition(block.kind)?.layer;
  if (layer === "card") {
    const middle = { x: move.x + block.w / 2, y: move.y + block.h / 2 };
    return frameAmong(frames, middle, block.id, blockOf);
  }
  if (!contains(block)) return undefined;
  const rect = { x: move.x, y: move.y, w: block.w, h: block.h };
  const except = new Set([block.id, ...lookup.held(block.id)]);
  return frameHoldingAmong(frames, rect, except, blockOf);
}

/**
 * The corner a text block's scale keeps in place: the one opposite the corner dragged, or its
 * center when Alt was held (ADR-0079).
 */
export function scaleAnchor(handle: string, fromCenter: boolean): string {
  if (fromCenter) return "center";
  const top = handle.startsWith("s") ? "top" : "bottom";
  const left = handle.endsWith("e") ? "left" : "right";
  return `${top}-${left}`;
}

/**
 * What a reshape asks of a text block beyond its box (ADR-0079): a corner scaled its type with
 * it, and a side fixed its width when it followed its text.
 */
function textCalls(change: Reshape, block: SceneBlock | undefined): CommandCall[] {
  if (change.scale !== undefined) {
    const { factor, handle, fromCenter } = change.scale;
    if (!Number.isFinite(factor) || factor <= 0) return [];
    const input = { id: change.id, factor, anchor: scaleAnchor(handle, fromCenter) };
    return [{ command: "board.text.scale", input }];
  }
  if (change.fixesWidth !== true || block?.style.widthMode === "fixed") return [];
  const patch = { widthMode: "fixed" };
  return [{ command: "board.block.style", input: { ids: [change.id], patch } }];
}

/**
 * The type size a fixed size scales to when a block of a kind that keeps its proportions (a
 * sticky) is resized by `factor` (#217): to a tenth, held within the sizes its kind takes;
 * undefined for Auto, no size, a kind that does not keep its proportions, or a factor that is no
 * number above zero.
 */
export function scaledFixedSize(block: SceneBlock, factor: number): number | undefined {
  const definition = blockDefinition(block.kind);
  if (definition === undefined || definition.resize !== "keep-ratio") return undefined;
  const declared = declarationOf(definition.style, "fontSize");
  const size = readStyle(definition, block.style).fontSize;
  if (declared?.type !== "number" || typeof size !== "number") return undefined;
  if (!Number.isFinite(factor) || factor <= 0) return undefined;
  const scaled = Math.round(size * factor * 10) / 10;
  if (!Number.isFinite(scaled)) return undefined;
  return Math.min(declared.maximum, Math.max(declared.minimum, scaled));
}

/**
 * The call that scales a fixed type size with its block when a reshape resized a block that
 * keeps its proportions (#217), so its text keeps its place in it; none when it has no fixed
 * size or its size stays.
 */
function sizeCalls(change: Reshape, block: SceneBlock | undefined): CommandCall[] {
  if (block === undefined || !(block.w > 0) || change.w === block.w) return [];
  const size = scaledFixedSize(block, change.w / block.w);
  if (size === undefined || size === block.style.fontSize) return [];
  return [{ command: "board.block.style", input: { ids: [change.id], patch: { fontSize: size } } }];
}

/**
 * Resizes blocks as one change: each block's new place, when a handle moved its left or top
 * side, and its new size; for a text block, its type scaled by a corner or its width fixed by a
 * side, in the same change, so one undo takes back the whole drag.
 */
export function reshapeBlocks(
  changes: readonly Reshape[],
  blocks: readonly SceneBlock[] = [],
): CommandCall[] {
  return [...framedReshape(changes, blocks).calls];
}

/**
 * Resizes blocks as one change, as `reshapeBlocks` does; with `capture` and without
 * `keepParents`, each resized frame takes in the cards whose middle it now covers and lets go of
 * those it held whose middle it no longer does, in the same change (#110).
 */
export function framedReshape(
  changes: readonly Reshape[],
  source: BlockSource = [],
  options: FramingOptions = {},
): FramedCalls {
  const lookup = lookupFrom(source);
  // Only the blocks being reshaped are read by id.
  const byId = new Map<string, SceneBlock>();
  for (const change of changes) {
    const block = lookup.block(change.id);
    if (block !== undefined) byId.set(change.id, block);
  }
  const calls = reshapeCalls(changes, byId);
  if (options.capture === undefined || options.keepParents === true) {
    return { ...joinedCaptures([]), calls };
  }
  const heldBy = options.capture.heldBy;
  const reshaped = new Set(changes.map((change) => change.id));
  const captured = joinedCaptures(changes.flatMap((change) => {
    const frame = byId.get(change.id);
    return frame === undefined ? [] : [frameCaptureIn(frame, change, lookup, reshaped, heldBy)];
  }));
  return { ...captured, calls: [...calls, ...captured.calls] };
}

/**
 * The edits of a reshape: each block's scale or fixed width, its place when a handle moved its
 * left or top side, and its size.
 */
function reshapeCalls(
  changes: readonly Reshape[],
  byId: ReadonlyMap<string, SceneBlock>,
): CommandCall[] {
  return changes.flatMap((change) => {
    const block = byId.get(change.id);
    // A scale moves and resizes the stored box itself, so the box the drag drew follows it.
    const scaled = change.scale !== undefined;
    const moved = scaled || block === undefined || block.x !== change.x || block.y !== change.y;
    const resized = scaled || block === undefined || block.w !== change.w ||
      block.h !== change.h;
    // The scale goes first, so the box the drag drew is the one the block keeps.
    const calls: CommandCall[] = [...textCalls(change, block), ...sizeCalls(change, block)];
    if (moved) {
      calls.push({
        command: "board.block.move",
        input: { id: change.id, x: change.x, y: change.y },
      });
    }
    if (resized) {
      calls.push({
        command: "board.block.resize",
        input: { id: change.id, w: change.w, h: change.h },
      });
    }
    return calls;
  });
}

/**
 * Removes blocks.
 */
export function removeBlocks(ids: readonly string[]): CommandCall[] {
  return ids.map((id) => ({ command: "board.block.remove", input: { id } }));
}

/**
 * The call that turns blocks `ids` to `degrees`, clockwise about each one's middle, as one change
 * (#97, ADR-0104).
 */
export function rotateBlocks(ids: readonly string[], degrees: number): CommandCall[] {
  return [{ command: "board.block.rotate", input: { ids: [...ids], rotation: degrees } }];
}

/**
 * The calls that turn several blocks together as one change (#103, ADR-0231): the moves land as
 * `framedMove` lands them, frames and all, and the turns follow, one `board.block.rotate` for each
 * angle, so blocks that end at the same angle share a call.
 */
export function rotateGroup(
  turn: GroupTurn,
  blocks: readonly SceneBlock[],
  options: FramingOptions = {},
): FramedCalls {
  const framed = framedMove(turn.moves, blocks, options);
  // Blocks named twice turn to the angle they were named with last.
  const angles = new Map(turn.turns.map((turned) => [turned.id, turned.rotation]));
  const byAngle = new Map<number, string[]>();
  for (const [id, rotation] of angles) {
    if (!Number.isFinite(rotation)) continue;
    const ids = byAngle.get(rotation) ?? [];
    ids.push(id);
    byAngle.set(rotation, ids);
  }
  const turns = [...byAngle].flatMap(([rotation, ids]) => rotateBlocks(ids, rotation));
  return { ...framed, calls: [...framed.calls, ...turns] };
}

/**
 * The call that moves one end of connector `id` to a block, attached at `anchor` (#48), or frees
 * it at a point on the board, where it takes no anchor (ADR-0089).
 */
export function reconnectEnd(
  id: string,
  end: ConnectorEnd,
  target: ConnectorTarget,
  anchor: ConnectorAnchor,
): CommandCall[] {
  const to = typeof target === "string" ? { block: target, anchor } : { point: target };
  return [{ command: "board.connector.reconnect", input: { id, end, ...to } }];
}

/**
 * The call that sets connector `id` to run through `points`, the whole list, as one change
 * (#102, ADR-0198); an empty list straightens it.
 */
export function bendConnector(id: string, points: readonly Waypoint[]): CommandCall[] {
  const listed = points.map((point) => ({ x: point.x, y: point.y }));
  return [{ command: "board.connector.waypoints.set", input: { id, points: listed } }];
}

/**
 * The call that removes connectors `ids` as one change (#44), or none for no connector.
 */
export function removeConnectors(ids: readonly string[]): CommandCall[] {
  return ids.length === 0 ? [] : [{ command: "board.connectors.remove", input: { ids: [...ids] } }];
}

/**
 * The text edits that turn `before` into `after`: one deletion and one insertion around the
 * part that changed, so typing becomes the smallest edit and merges with others' typing.
 */
export function textEdits(id: string, before: string, after: string): CommandCall[] {
  if (before === after) return [];
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start && end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) end++;
  // Never split a character made of two UTF-16 units: the board refuses half of one.
  const isHigh = (unit: string | undefined) => unit !== undefined && /[\uD800-\uDBFF]/.test(unit);
  const isLow = (unit: string | undefined) => unit !== undefined && /[\uDC00-\uDFFF]/.test(unit);
  if (start > 0 && isHigh(before[start - 1])) start--;
  if (end > 0 && isLow(before[before.length - end])) end--;
  const removed = before.length - start - end;
  const inserted = after.slice(start, after.length - end);
  const calls: CommandCall[] = [];
  if (removed > 0) {
    calls.push({ command: "board.text.delete", input: { id, at: start, length: removed } });
  }
  if (inserted.length > 0) {
    calls.push({ command: "board.text.insert", input: { id, at: start, text: inserted } });
  }
  return calls;
}

/**
 * Renames a block, when its title changed.
 */
export function renameBlock(id: string, before: string, after: string): CommandCall[] {
  return before === after ? [] : [{ command: "board.block.rename", input: { id, title: after } }];
}

/**
 * Draws a connector from one block to another, or with a free end at a point (ADR-0089), in
 * `style` when it is given (a line tool preset, #73), else as `board.connector.add` makes it.
 */
export function connectBlocks(
  from: ConnectorTarget,
  to: ConnectorTarget,
  id: string = newItemId("c"),
  anchors: { readonly fromAnchor?: ConnectorAnchor; readonly toAnchor?: ConnectorAnchor } = {},
  style?: ConnectorStyle,
): CommandCall[] {
  // An `auto` end is left out, as the board stores nothing for one.
  const ends = Object.fromEntries(
    Object.entries(anchors).filter(([, anchor]) => anchor !== undefined && anchor !== "auto"),
  );
  const styled = style === undefined ? {} : { style: { ...style } };
  return [{ command: "board.connector.add", input: { id, from, to, ...ends, ...styled } }];
}
