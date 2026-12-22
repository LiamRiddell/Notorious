/**
 * @module
 * Duplicates and pastes on the story harness's fake board, planned as the core plans them: the
 * same model functions make the fragment, choose where a duplicate goes and make the edits
 * (`@notorious/model/fragment`, which holds no CRDT), and the fake board applies the edits to its
 * own blocks. Only the questions the core's board answers through its spatial index (is a place
 * free, which frame holds a point) are answered here by looking at every block, which a story's
 * small board allows.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import {
  blockDefinition,
  type BlockStyle,
  CONNECTOR_SIDES,
  facingBack,
  isBlockKind,
  NEXT_STICKY_DIRECTIONS,
  nextStickyPlace,
  plainConnectorStyle,
  quickCreatePlace,
  STICKY_COLORS,
  STICKY_SIZE_NAMES,
} from "@notorious/model/blocks";
import {
  boundsOfBlocks,
  copyOperations,
  type CopyResult,
  DUPLICATE_DIRECTIONS,
  type DuplicateDirection,
  duplicateShift,
  type FragmentResult,
  joinsFrames,
  readFragment,
} from "@notorious/model/fragment";
import type { BoardOperation } from "@notorious/protocol";
import {
  clipboardOperations,
  MAP_LEVEL_GAP,
  MAP_SIBLING_GAP,
  mapChildren,
  mapParent,
  type MapRelation,
  PASTE_AS,
  type PastedSticky,
} from "@notorious/commands";
import { sceneFragment } from "../../packages/app/src/boardFragments.ts";
import { keyOnTop } from "./fakeStacking.ts";

/**
 * The blocks and connectors a copy is planned against and added to, and the top-level copies it
 * made.
 */
export interface CopyDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly connectors: Map<string, SceneConnector>;
  readonly changedBlocks: Set<string>;
  readonly changedConnectors: Set<string>;
  readonly created: string[];
}

/**
 * A rectangle on the board.
 */
interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Whether two rectangles overlap with some area.
 */
function overlap(first: Rect, second: Rect): boolean {
  return first.x < second.x + second.w && second.x < first.x + first.w &&
    first.y < second.y + second.h && second.y < first.y + first.h;
}

/**
 * The innermost frame holding a point.
 */
function frameAt(
  blocks: ReadonlyMap<string, SceneBlock>,
  x: number,
  y: number,
): string | null {
  let found: SceneBlock | null = null;
  for (const block of blocks.values()) {
    if (blockDefinition(block.kind)?.canContain !== true) continue;
    const inside = x >= block.x && x <= block.x + block.w && y >= block.y &&
      y <= block.y + block.h;
    if (inside && (found === null || block.w * block.h < found.w * found.h)) {
      found = block;
    }
  }
  return found?.id ?? null;
}

/**
 * The frames around blocks `ids`, at any depth.
 */
function framesAround(
  blocks: ReadonlyMap<string, SceneBlock>,
  ids: readonly string[],
): Set<string> {
  const around = new Set<string>();
  for (const id of ids) {
    let at = blocks.get(id)?.parent ?? null;
    while (at !== null && !around.has(at)) {
      around.add(at);
      at = blocks.get(at)?.parent ?? null;
    }
  }
  return around;
}

/**
 * Applies a copy's edits to the draft: each block whole, its text in parts, each connector.
 */
function applyCopy(
  draft: CopyDraft,
  operations: readonly BoardOperation[],
): string | undefined {
  // A block arrives whole, then any text too long for one edit, then the connectors.
  for (const operation of operations) {
    if (operation.action === "add") {
      const block = operation.block;
      if (!isBlockKind(block.kind) || draft.blocks.has(block.id)) {
        return "not a new block";
      }
      draft.blocks.set(block.id, {
        id: block.id,
        kind: block.kind,
        x: block.x,
        y: block.y,
        w: block.w,
        h: block.h,
        title: block.title ?? "",
        text: block.text ?? "",
        parent: block.parent ?? null,
        collapsed: block.collapsed === true,
        z: keyOnTop(draft.blocks, block.kind, draft.connectors.values()),
        locked: false,
        lockedBy: null,
        style: Object.freeze({ ...block.style }),
        // A link travels with its block (#226); a pasted link card holds its address (#181).
        ...(block.href === undefined ? {} : { href: block.href }),
      });
      draft.changedBlocks.add(block.id);
    } else if (operation.action === "insert") {
      const block = draft.blocks.get(operation.id);
      if (block === undefined) return "no such block";
      draft.blocks.set(block.id, {
        ...block,
        text: block.text + operation.text,
      });
    } else if (operation.action === "connect") {
      const { id, from, to, fromAnchor, toAnchor, style } = operation;
      draft.connectors.set(id, {
        id,
        from,
        to,
        label: operation.label ?? "",
        ...(fromAnchor === undefined ? {} : { fromAnchor }),
        ...(toAnchor === undefined ? {} : { toAnchor }),
        // The line's look, as the core keeps it (#166 checks a mind map's lines are elbowed).
        ...(style === undefined ? {} : { style }),
        z: keyOnTop(draft.blocks, "note", draft.connectors.values()),
      });
      draft.changedConnectors.add(id);
    } else return `a copy made a ${operation.action} edit`;
  }
  return undefined;
}

/**
 * A copy's edits applied to the draft, or why it is refused.
 */
function finish(
  draft: CopyDraft,
  plan: CopyResult<
    { readonly operations: BoardOperation[]; readonly created: string[] }
  >,
): string | undefined {
  if (!plan.ok) return plan.message;
  const refusal = applyCopy(draft, plan.operations);
  if (refusal === undefined) draft.created.push(...plan.created);
  return refusal;
}

/**
 * What a direction field holds, when it holds one.
 */
function directionOf(value: unknown): DuplicateDirection | undefined {
  return DUPLICATE_DIRECTIONS.find((direction) => direction === value);
}

/**
 * A point an input names, when it names one with finite numbers.
 */
function pointOf(value: unknown): { x: number; y: number } | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const x: unknown = Reflect.get(value, "x");
  const y: unknown = Reflect.get(value, "y");
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) &&
      Number.isFinite(y)
    ? { x, y }
    : undefined;
}

/**
 * Runs `board.block.duplicate` on the draft, as the core does.
 */
export function duplicateInDraft(
  draft: CopyDraft,
  input: Readonly<Record<string, unknown>>,
  newId: (prefix: "b" | "c") => string,
): string | undefined {
  // The fragment, the place the core's search would choose, then the copy's edits.
  const ids = input["blocks"];
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
    return "not ids";
  }
  const made: FragmentResult = sceneFragment(
    [...draft.blocks.values()],
    [...draft.connectors.values()],
    ids,
    null,
  );
  if (!made.ok) return made.message;
  const around = framesAround(draft.blocks, ids);
  const free = (rect: Rect) =>
    ![...draft.blocks.values()].some((block) => !around.has(block.id) && overlap(block, rect));
  const offset = pointOf(input["offset"]);
  const direction = directionOf(input["direction"]);
  const placed = duplicateShift(made.fragment, { direction, offset }, free);
  if (!placed.ok) return placed.message;
  return finish(
    draft,
    copyOperations(made.fragment, {
      ...placed.shift,
      frameFor: (block, center) =>
        joinsFrames(block) ? frameAt(draft.blocks, center.x, center.y) : null,
      newId,
    }),
  );
}

/**
 * Runs `board.blocks.paste` on the draft, as the core does.
 */
export function pasteInDraft(
  draft: CopyDraft,
  input: Readonly<Record<string, unknown>>,
  newId: (prefix: "b" | "c") => string,
): string | undefined {
  const read = readFragment(input["fragment"]);
  if (!read.ok) return read.message;
  const at = pointOf(input["at"]);
  const bounds = boundsOfBlocks(read.fragment.blocks);
  const shift = at === undefined ? { dx: 0, dy: 0 } : {
    dx: Math.round(at.x - (bounds.x + bounds.w / 2)),
    dy: Math.round(at.y - (bounds.y + bounds.h / 2)),
  };
  const parent = input["parent"];
  return finish(
    draft,
    copyOperations(read.fragment, {
      ...shift,
      frameFor: (block, center) => {
        if (typeof parent === "string" || parent === null) return parent;
        return joinsFrames(block) ? frameAt(draft.blocks, center.x, center.y) : null;
      },
      newId,
    }),
  );
}

/**
 * Adds a connected copy of a block beside it, as `board.block.add_connected` plans it in the core
 * (#79): the block's kind, size and style a gap away on its side, further out past cards in the
 * way, in its frame when it fits, joined side to facing side unless `connect` is false.
 */
export function addConnectedInDraft(
  draft: CopyDraft,
  input: Readonly<Record<string, unknown>>,
  newId: (prefix: "b" | "c") => string,
): string | undefined {
  // The block, a side and a kind that is no frame, as the core's plan checks them.
  const source = typeof input["id"] === "string" ? draft.blocks.get(input["id"]) : undefined;
  if (source === undefined) return "no such block";
  const side = CONNECTOR_SIDES.find((one) => one === input["side"]);
  if (side === undefined) return "not a side";
  const definition = blockDefinition(source.kind);
  if (definition === undefined || definition.canContain) {
    return "a frame adds no connected copy";
  }
  // The first spot no card or shape takes, a frame's inside counting as free board.
  const taken = (rect: Rect) =>
    [...draft.blocks.values()].some((block) =>
      blockDefinition(block.kind)?.canContain !== true && overlap(block, rect)
    );
  const place = quickCreatePlace(source, side, taken);
  const edges = [place.x, place.y, place.x + place.w, place.y + place.h];
  if (!edges.every((value) => Math.abs(value) <= 1e9)) {
    return "past the edge of the board";
  }
  // In the block's frame when the copy fits there; then the copy and its connector.
  const frame = source.parent === null ? undefined : draft.blocks.get(source.parent);
  const fits = frame !== undefined && place.x >= frame.x &&
    place.y >= frame.y &&
    place.x + place.w <= frame.x + frame.w &&
    place.y + place.h <= frame.y + frame.h;
  const id = newId("b");
  const operations: BoardOperation[] = [{
    action: "add",
    block: {
      id,
      kind: definition.kind,
      ...place,
      title: definition.defaultTitle([]),
      // As the core's plan: the copy of a map root is an ordinary block, never a second root.
      style: omitMapMarks(source.style),
      ...(fits && frame !== undefined ? { parent: frame.id } : {}),
    },
  }];
  if (input["connect"] !== false) {
    operations.push({
      action: "connect",
      id: newId("c"),
      from: source.id,
      to: id,
      fromAnchor: side,
      toAnchor: facingBack(side),
      // The joining line's style, the person's last line style (#200), as the core takes it.
      style: { shape: "elbowed", ...plainConnectorStyle(input["line"]) },
    });
  }
  return finish(draft, { ok: true, operations, created: [id] });
}

/**
 * Adds the next sticky beside a sticky, as `board.sticky.add_next` plans it in the core (#205):
 * empty, with its style and size, 20 units to its right or below it, further out past cards in
 * the way, in the frame under its middle.
 */
export function addNextStickyInDraft(
  draft: CopyDraft,
  input: Readonly<Record<string, unknown>>,
  newId: (prefix: "b" | "c") => string,
): string | undefined {
  const source = typeof input["from"] === "string" ? draft.blocks.get(input["from"]) : undefined;
  if (source === undefined) return "no such block";
  if (source.kind !== STICKY.kind) {
    return "Only sticky notes can add a next sticky";
  }
  const direction = NEXT_STICKY_DIRECTIONS.find((one) => one === input["direction"]);
  if (direction === undefined) return "not a direction";
  // The first spot no card or shape takes, a frame's inside counting as free board.
  const taken = (rect: Rect) =>
    [...draft.blocks.values()].some((block) =>
      blockDefinition(block.kind)?.canContain !== true && overlap(block, rect)
    );
  const place = nextStickyPlace(source, direction, taken);
  const edges = [place.x, place.y, place.x + place.w, place.y + place.h];
  if (!edges.every((value) => Math.abs(value) <= 1e9)) {
    return "past the edge of the board";
  }
  // In the frame under its middle, by the capture rule; then the empty sticky with its style.
  const parent = frameAt(
    draft.blocks,
    place.x + place.w / 2,
    place.y + place.h / 2,
  );
  const id = newId("b");
  const operations: BoardOperation[] = [{
    action: "add",
    block: {
      id,
      kind: STICKY.kind,
      ...place,
      title: STICKY.defaultTitle([]),
      style: { ...source.style },
      ...(parent === null ? {} : { parent }),
    },
  }];
  return finish(draft, { ok: true, operations, created: [id] });
}

/**
 * The lowest of blocks `ids`, by their bottom edge, or undefined for none.
 */
function lowestOf(
  draft: CopyDraft,
  ids: readonly string[],
): SceneBlock | undefined {
  return ids.flatMap((id) => draft.blocks.get(id) ?? []).reduce<
    SceneBlock | undefined
  >(
    (low, block) => low === undefined || block.y + block.h > low.y + low.h ? block : low,
    undefined,
  );
}

/**
 * A style without the marks of a mind map's root: `mapRoot` and `mapLayout` belong to the root
 * alone.
 */
function omitMapMarks(style: BlockStyle): BlockStyle {
  const { mapRoot: _root, mapLayout: _layout, ...rest } = style;
  return rest;
}

/**
 * Adds a mind map child or sibling to a node, as `board.mindmap.child` and
 * `board.mindmap.sibling` plan it in the core (#166): a copy with no text, to the node's right or
 * below its last child, or below the node, joined by an elbowed line from the parent's right.
 */
export function mapNodeInDraft(
  draft: CopyDraft,
  input: Readonly<Record<string, unknown>>,
  relation: MapRelation,
  newId: (prefix: "b" | "c") => string,
): string | undefined {
  // The node, no frame, and its parent: itself for a child, the block a line comes from for a
  // sibling.
  const node = typeof input["id"] === "string" ? draft.blocks.get(input["id"]) : undefined;
  if (node === undefined) return "no such block";
  const definition = blockDefinition(node.kind);
  if (definition === undefined || definition.canContain) {
    return "a frame is no mind map node";
  }
  const lines = [...draft.connectors.values()];
  const parent = relation === "child" ? node.id : mapParent(lines, node.id);
  if (parent === null) return "a root has no sibling";
  // Right of a childless node, else below its lowest child or itself, past cards in the way.
  const taken = (rect: Rect) =>
    [...draft.blocks.values()].some((block) =>
      blockDefinition(block.kind)?.canContain !== true && overlap(block, rect)
    );
  const lowest = relation === "child" ? lowestOf(draft, mapChildren(lines, node.id)) : node;
  // A child may name the side it grows on, as a press on a plus circle does; none grows right.
  const side = CONNECTOR_SIDES.find((one) => one === input["side"]) ?? "right";
  const place = lowest === undefined
    ? quickCreatePlace(node, side, taken, MAP_LEVEL_GAP, 50)
    : quickCreatePlace(
      { ...lowest, w: node.w, h: node.h },
      "bottom",
      taken,
      MAP_SIBLING_GAP,
      50,
    );
  // In the node's frame when it fits; then the copy and the elbowed line from the parent.
  const frame = node.parent === null ? undefined : draft.blocks.get(node.parent);
  const fits = frame !== undefined && place.x >= frame.x &&
    place.y >= frame.y &&
    place.x + place.w <= frame.x + frame.w &&
    place.y + place.h <= frame.y + frame.h;
  const id = newId("b");
  const operations: BoardOperation[] = [{
    action: "add",
    block: {
      id,
      kind: definition.kind,
      ...place,
      title: definition.defaultTitle([]),
      // A child never copies the root's mark or its layout (ADR-0423).
      style: omitMapMarks(node.style),
      ...(fits && frame !== undefined ? { parent: frame.id } : {}),
    },
  }, {
    action: "connect",
    id: newId("c"),
    from: parent,
    to: id,
    fromAnchor: relation === "child" && lowest === undefined ? side : "right",
    toAnchor: relation === "child" && lowest === undefined ? facingBack(side) : "left",
    style: { shape: "elbowed" },
  }];
  return finish(draft, { ok: true, operations, created: [id] });
}

/**
 * A text field of an input, when it holds text.
 */
function textOf(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * The color and size of pasted stickies (#655), each kept only when it names a sticky color or
 * size.
 */
function stickyOf(value: unknown): PastedSticky | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const color = STICKY_COLORS.find((each) => each === Reflect.get(value, "color"));
  const size = STICKY_SIZE_NAMES.find((each) => each === Reflect.get(value, "size"));
  return { color, size };
}

/**
 * A table field of an input, when it holds rows of text cells.
 */
function tableOf(value: unknown): string[][] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: string[][] = [];
  for (const row of value) {
    if (!Array.isArray(row)) return undefined;
    const cells: string[] = [];
    for (const cell of row) {
      if (typeof cell !== "string") return undefined;
      cells.push(cell);
    }
    rows.push(cells);
  }
  return rows;
}

/**
 * Runs `board.clipboard.paste` on the draft, as the core plans it (#193): one note made from the
 * text, HTML or address, or stickies from cells or lines in the color and size asked for (#655),
 * centered on `at`, in `parent` or the frame there.
 */
export function pasteTextInDraft(
  draft: CopyDraft,
  input: Readonly<Record<string, unknown>>,
  newId: (prefix: "b" | "c") => string,
): string | undefined {
  const at = pointOf(input["at"]);
  if (at === undefined) return "not a place";
  const parent = input["parent"];
  try {
    const plan = clipboardOperations({
      text: textOf(input["text"]),
      html: textOf(input["html"]),
      url: textOf(input["url"]),
      table: tableOf(input["table"]),
      as: PASTE_AS.find((as) => as === input["as"]),
      asIs: input["asIs"] === true,
      embed: input["embed"] === true,
      sticky: stickyOf(input["sticky"]),
      at,
      ...(typeof parent === "string" || parent === null ? { parent } : {}),
    }, {
      frameAt: (x, y) => frameAt(draft.blocks, x, y),
      newId: () => newId("b"),
    });
    return finish(draft, { ok: true, ...plan });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
