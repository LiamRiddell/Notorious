/**
 * @module
 *
 * The edits that undo an edit. They are worked out from the board just before the edit is
 * applied, so they put back exactly what it changed: a move remembers where the block was, a
 * removal remembers the whole block, its text, the blocks it contained and the connectors
 * that touched it.
 *
 * Working them out per edit, rather than per command, means every command has an inverse
 * without writing one, and an edit that depends on the edits before it in the same command
 * is undone against the board as those edits left it.
 */
import type { Block, Board, Connector } from "@notorious/model";
import { blockDefinition, copyTable, isPlainStyle, type TextFormat } from "@notorious/model/blocks";
import { tableInverse } from "./tableInverse.ts";

import {
  type BlockSpecification,
  type BoardOperation,
  type CommentOperation,
  CONNECTOR_STYLE_FIELDS,
  isCommentOperation,
  LABEL_DEFAULT_SIZE,
  type LineFormat,
  type Reactor,
  STYLE_FIELDS,
  type StyleField,
  type StylePatch,
  type TextMark,
} from "@notorious/protocol";

/**
 * The `reactions` field of an add edit that puts `block` back: copies of the reactions it holds,
 * left out when it holds none.
 */
function heldReactions(
  block: Block,
): { reactions?: NonNullable<BlockSpecification["reactions"]> } {
  if (block.reactions === undefined) return {};
  return {
    reactions: block.reactions.map(({ emoji, by }) => ({
      emoji,
      by: by.map((reactor) => ({ ...reactor })),
    })),
  };
}

/**
 * The flags of an add edit that puts a mirrored block back mirrored (ADR-0218), each only when
 * true.
 */
function heldFlips(block: Block): { flipX?: true; flipY?: true } {
  return {
    ...(block.flipX === true ? { flipX: true } : {}),
    ...(block.flipY === true ? { flipY: true } : {}),
  };
}

/**
 * What a block about to be removed holds of its kind's own, for the add edit that puts it back: a
 * drawing's points (ADR-0106), an image's picture (ADR-0117), a heavy block's pointer (ADR-0404)
 * and a table's columns, rows, cells, files and view (ADR-0331), each only when it holds one.
 */
function heldData(
  block: Block,
): Pick<BlockSpecification, "points" | "image" | "content" | "table"> {
  return {
    ...(block.points === undefined ? {} : { points: block.points }),
    ...(block.image === undefined ? {} : { image: block.image }),
    ...(block.content === undefined ? {} : { content: { asset: block.content.asset } }),
    ...(block.table === undefined ? {} : { table: copyTable(block.table) }),
  };
}

/**
 * The edits that put back a block about to be removed: the block with its text and its place
 * in a frame, then the blocks it contained, then the connectors that touched it.
 */
function restoreBlock(board: Board, block: Block): BoardOperation[] {
  // The block first, whole, so the edits after it have something to point at.
  const restore: BoardOperation[] = [{
    action: "add",
    block: {
      id: block.id,
      kind: block.kind,
      x: block.x,
      y: block.y,
      w: block.w,
      h: block.h,
      title: block.title,
      text: block.text,
      collapsed: block.collapsed,
      ...(block.parent === null ? {} : { parent: block.parent }),
      ...(Object.keys(block.style).length === 0 ? {} : { style: block.style }),
      // The block comes back at its own place in the stacking order; one that had no key gets
      // one above the top, as it would have drawn before any keyed block came.
      ...(block.z === "" ? {} : { z: block.z }),
      // A board link comes back pointing where it pointed, and a frame in its format.
      ...(block.target === undefined ? {} : { target: block.target }),
      ...(block.preset === undefined || block.preset === "custom" ? {} : { preset: block.preset }),
      ...(block.contentHidden === true ? { contentHidden: true } : {}),
      ...(block.clip === true ? { clip: true } : {}),
      // A turned block comes back at its angle (ADR-0104).
      ...(block.rotation === undefined ? {} : { rotation: block.rotation }),
      ...heldFlips(block),
      ...(block.href === undefined ? {} : { href: block.href }),
      // A block that folded away what it leads to comes back folded (ADR-0139).
      ...(block.folded === true ? { folded: true } : {}),
      // A frame comes back at its place in the order of frames (ADR-0205).
      ...(block.frameOrder === undefined ? {} : { frameOrder: block.frameOrder }),
      // A drawing comes back with its points, an image with its picture and a table with its data.
      ...heldData(block),
      // Its text comes back with its marks and its lines' list format (ADR-0121).
      ...(block.marks === undefined ? {} : { marks: block.marks.map((mark) => ({ ...mark })) }),
      ...(block.lines === undefined ? {} : { lines: block.lines.map((line) => ({ ...line })) }),
      // A sticky comes back with its tags (ADR-0123).
      ...(block.tags === undefined ? {} : { tags: [...block.tags] }),
      // It comes back on the layer it named (ADR-0134).
      ...(block.layer === undefined ? {} : { layer: block.layer }),
      // It comes back with the reactions it held (#894, ADR-0184): this edit is the server's own,
      // read from the board before the removal, and only an undo or a redo applies it as that.
      ...heldReactions(block),
      // And with the stamps it held (#227, ADR-0226), which only an undo or a redo may carry.
      ...(block.created === undefined ? {} : { created: block.created }),
      ...(block.edited === undefined ? {} : { edited: block.edited }),
    },
  }];
  // Removing a block takes its contents out of it and its connectors away; put both back.
  for (const child of board.childrenOf(block.id)) {
    restore.push({ action: "parent", id: child, parent: block.id });
  }
  for (const connector of board.connectorsTouching(block.id)) {
    restore.push(restoreConnector(connector));
  }
  return restore;
}

/**
 * The edit that puts a connector back as it was, at its place in the stacking order.
 */
function restoreConnector(connector: Connector): BoardOperation {
  // Its labels come back whole (ADR-0176); `label` is only the first one's text.
  const { z, style, label: _label, labels, ...fields } = connector;
  return {
    action: "connect",
    ...fields,
    ...(labels === undefined ? {} : { labels: labels.map((each) => ({ ...each })) }),
    ...(z === "" ? {} : { z }),
    // Its style comes back with it (ADR-0100); a connector that sets none carries none.
    ...(isPlainStyle(style) ? {} : { style }),
  };
}

/**
 * The edit that sets back each style field a `line` edit names, as the connector stores it, or
 * resets it with null when it stores none (ADR-0100).
 */
function lineInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "line" }>,
): BoardOperation[] {
  if (!board.hasConnector(operation.id)) return [];
  const style: Record<string, string | number | null> = {};
  for (const field of CONNECTOR_STYLE_FIELDS) {
    if (!Object.hasOwn(operation.style, field)) continue;
    style[field] = board.connectorStyleField(operation.id, field) ?? null;
  }
  return [{ action: "line", id: operation.id, style }];
}

/**
 * The edit that sets a label back as it was before a `label` edit (ADR-0176), or removes it when
 * the edit adds it.
 */
function labelInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "label" }>,
): BoardOperation[] {
  const connector = board.connector(operation.id);
  if (connector === undefined) return [];
  const { id, label } = operation;
  const before = connector.labels?.find((each) => each.id === label);
  if (before === undefined) return [{ action: "label", id, label, text: "" }];
  const { text, position, orientation, size, color } = before;
  return [{
    action: "label",
    id,
    label,
    text,
    position,
    orientation: orientation ?? "horizontal",
    size: size ?? LABEL_DEFAULT_SIZE,
    color: color ?? "auto",
  }];
}

/**
 * The edit that sets a connector's waypoints back as they were before a `waypoints` edit
 * (ADR-0198): the whole list, or an empty one when it had none.
 */
function waypointsInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "waypoints" }>,
): BoardOperation[] {
  const connector = board.connector(operation.id);
  if (connector === undefined) return [];
  const points = connector.waypoints?.map((each) => ({ x: each.x, y: each.y })) ?? [];
  return [{ action: "waypoints", id: operation.id, points }];
}

/**
 * The edits that undo a connector edit: a drawn connector is removed, a removed one comes back
 * as it was, and a moved end goes back to the block and the anchor it had, or to its point.
 */
function connectorInverse(
  board: Board,
  operation: Extract<
    BoardOperation,
    { action: "connect" | "disconnect" | "reconnect" | "line" | "label" | "waypoints" | "reverse" }
  >,
): BoardOperation[] {
  if (operation.action === "connect") return [{ action: "disconnect", id: operation.id }];
  if (operation.action === "line") return lineInverse(board, operation);
  if (operation.action === "label") return labelInverse(board, operation);
  if (operation.action === "waypoints") return waypointsInverse(board, operation);
  // A reversed connector is reversed again.
  if (operation.action === "reverse") {
    return board.hasConnector(operation.id) ? [{ action: "reverse", id: operation.id }] : [];
  }
  const connector = board.connector(operation.id);
  if (connector === undefined) return [];
  if (operation.action === "disconnect") return [restoreConnector(connector)];
  const { id, end } = operation;
  const target = connector[end];
  // A free end goes back to its point (ADR-0089).
  if (typeof target !== "string") return [{ action: "reconnect", id, end, point: target }];
  const anchor = end === "from" ? connector.fromAnchor : connector.toAnchor;
  return [{ action: "reconnect", id, end, block: target, anchor }];
}

/**
 * The edit that undoes a lock change: the block set back as it was, so undoing a lock unlocks it
 * and undoing an unlock locks it again, in the name of whoever undoes it (#132). Empty for no such
 * block.
 */
function lockInverse(board: Board, id: string, item?: "connector"): BoardOperation[] {
  // A line's lock is read from the line (#1099), and its inverse names the line again.
  if (item === "connector") {
    const lock = board.connectorLockOf(id);
    return lock === undefined ? [] : [{ action: "lock", id, locked: lock.locked, item }];
  }
  const locked = board.isLocked(id);
  return locked === undefined ? [] : [{ action: "lock", id, locked }];
}

/**
 * The edit that undoes a collapse change: the block set back as it was. Read from the one field,
 * not the whole block, since collapsing thousands of cards reads each once. Empty for no such
 * block, and for the unfolding of a block that cannot fold again.
 */
function collapseInverse(board: Board, id: string): BoardOperation[] {
  const stored = board.fieldOf(id, "collapsed");
  if (stored === undefined) return [];
  // Unfolding a block of a kind that does not fold (one an older board left folded, #1506) has
  // no undo: the board refuses folding it, and it is drawn open either way.
  const kind = board.kindOf(id);
  if (
    stored === true && (kind === undefined || blockDefinition(kind)?.fields.collapsible !== true)
  ) {
    return [];
  }
  return [{ action: "collapse", id, collapsed: stored === true }];
}

/**
 * The edit that undoes a reaction: the writer's own reaction set back as it was, so undoing one
 * takes it back and undoing a taken one puts it again (ADR-0184). Empty without a writer, for no
 * such block, and for an edit that changes nothing.
 */
function reactionInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "react" }>,
  writer: Reactor | undefined,
): BoardOperation[] {
  if (writer === undefined) return [];
  const had = board.hasReaction(operation.id, operation.emoji, writer);
  if (had === undefined || had === operation.on) return [];
  return [{ action: "react", id: operation.id, emoji: operation.emoji, on: had }];
}

/**
 * The edits that undo `operation`, read from `board` before it is applied. Empty when the
 * edit names something that does not exist: the board refuses such an edit anyway. `writer` is who
 * sends the edit, which a reaction's undo needs: the reaction is theirs.
 */
export function inverseOf(
  board: Board,
  operation: BoardOperation,
  writer?: Reactor,
): BoardOperation[] {
  if (operation.action === "react") return reactionInverse(board, operation, writer);
  if (operation.action === "tableEdit") return tableInverse(board, operation);
  if (operation.action === "add") return [{ action: "remove", id: operation.block.id }];
  if (
    operation.action === "connect" || operation.action === "disconnect" ||
    operation.action === "reconnect" || operation.action === "line" ||
    operation.action === "label" || operation.action === "waypoints" ||
    operation.action === "reverse"
  ) {
    return connectorInverse(board, operation);
  }
  if (operation.action === "z") return keyInverse(board, operation);
  // A start view is undone by setting back the one before, or none (ADR-0088).
  if (operation.action === "startView") return [{ action: "startView", rect: board.startView() }];
  // A background is undone by setting back the one before, or none (ADR-0254).
  if (operation.action === "background") {
    return [{ action: "background", name: board.background() }];
  }
  if (operation.action === "lock") return lockInverse(board, operation.id, operation.item);
  if (operation.action === "collapse") return collapseInverse(board, operation.id);
  if (operation.action === "style") return styleInverse(board, operation);
  if (
    operation.action === "tag" || operation.action === "tagRemove" ||
    operation.action === "blockTag"
  ) {
    return tagInverse(board, operation);
  }
  if (
    operation.action === "layer" || operation.action === "layerRemove" ||
    operation.action === "blockLayer"
  ) {
    return layerInverse(board, operation);
  }
  if (isCommentOperation(operation)) return commentInverse(board, operation);
  if (operation.action === "mark") return markInverse(board, operation);
  if (operation.action === "list") return listInverse(board, operation);
  if (operation.action === "move" || operation.action === "resize") {
    const quick = placeInverse(board, operation);
    if (quick !== undefined) return quick;
  }
  // Every other edit names a block; its undo sets back the fields the edit changes.
  return blockInverse(board, operation);
}

/**
 * The undo of a move or of a resize of a block with no frame options, read from the two fields
 * the edit changes rather than the whole block (#1324): reading a block whole costs tens of
 * microseconds, which a drag of 10,000 blocks pays 10,000 times. Undefined when the fields are
 * not two numbers or the block takes frame options, which the whole block is read for.
 */
function placeInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "move" | "resize" }>,
): BoardOperation[] | undefined {
  const { id } = operation;
  if (operation.action === "move") {
    const place = board.placeOf(id);
    return place === undefined ? undefined : [{ action: "move", id, x: place.x, y: place.y }];
  }
  // A frame's preset goes back with its size, so a frame, or a kind this build does not know, is
  // read whole.
  const definition = blockDefinition(board.kindOf(id));
  if (definition === undefined || definition.fields.framing === true) return undefined;
  const w = board.fieldOf(id, "w");
  const h = board.fieldOf(id, "h");
  if (typeof w !== "number" || typeof h !== "number") return undefined;
  return [{ action: "resize", id, w, h }];
}

/**
 * The edits that undo an edit of one block's own fields: they set back what the edit changes.
 */
function blockInverse(
  board: Board,
  operation: Extract<
    BoardOperation,
    {
      action:
        | "move"
        | "resize"
        | "title"
        | "fold"
        | "frameOrder"
        | "parent"
        | "target"
        | "format"
        | "rotate"
        | "flip"
        | "insert"
        | "delete"
        | "remove"
        | "link"
        | "picture"
        | "point"
        | "convert";
    }
  >,
): BoardOperation[] {
  const block = board.block(operation.id);
  if (block === undefined) return [];
  const { id } = block;
  switch (operation.action) {
    // The fields a move, a resize, a rename, a fold or a reframe change, as they were.
    case "move":
      return [{ action: "move", id, x: block.x, y: block.y }];
    case "resize":
      return resizeInverse(block);
    case "title":
      return [{ action: "title", id, title: block.title }];
    // A fold goes back to what it was, shown when it was not folded (ADR-0139).
    case "fold":
      return [{ action: "fold", id, folded: block.folded === true }];
    // A frame goes back to its place in the order of frames, or to none (ADR-0205).
    case "frameOrder":
      return [{ action: "frameOrder", id, frameOrder: block.frameOrder ?? null }];
    case "parent":
      return [{ action: "parent", id, parent: block.parent }];
    // A re-pointed link points back, or loses its target when it had none to read.
    case "target":
      return [{ action: "target", id, target: block.target ?? null }];
    // A frame's options go back to what they read, each the edit names (ADR-0090).
    case "format":
      return frameInverse(block, operation);
    // A turned block turns back to the angle it read, 0 for none (ADR-0104).
    case "rotate":
      return [{ action: "rotate", id, rotation: block.rotation ?? 0 }];
    // A flipped block flips back to what it read, each flag the edit names (ADR-0218).
    case "flip":
      return [{
        action: "flip",
        id,
        ...(operation.flipX === undefined ? {} : { flipX: block.flipX === true }),
        ...(operation.flipY === undefined ? {} : { flipY: block.flipY === true }),
      }];
    case "link":
      return [{ action: "link", id, href: block.href ?? null }];
    // A picture replaced or cropped goes back to the one it showed (ADR-0124).
    case "picture":
      return block.image === undefined
        ? []
        : [{ action: "picture", id, image: { ...block.image } }];
    // A pointer set or taken away goes back to what the block held, checked again (ADR-0404).
    case "point":
      return [{ action: "point", id, content: pointerOf(block) }];
    // A converted block converts back to the kind it was; the style it left behind comes back from
    // its hidden field, and its text, size and the rest from the edits that came with it (#173).
    case "convert":
      return [{ action: "convert", id, kind: block.kind }];
    // Text inserted is deleted again; text deleted is inserted again, read before it went.
    case "insert":
    case "delete":
      return textInverse(board, block, operation);
    case "remove":
      return restoreBlock(board, block);
  }
}

/**
 * The pointer a block holds, copied, or null for none (ADR-0404 §2).
 */
function pointerOf(block: Block): { asset: string } | null {
  return block.content === undefined ? null : { asset: block.content.asset };
}

/**
 * The edit that undoes a text edit: text inserted is deleted again; text deleted is inserted again,
 * read before it went, with exactly the marks and lines it had (ADR-0121).
 */
function textInverse(
  board: Board,
  block: Block,
  operation: Extract<BoardOperation, { action: "insert" | "delete" }>,
): BoardOperation[] {
  const { id } = block;
  if (operation.action === "insert") {
    return [{ action: "delete", id, at: operation.at, length: operation.text.length }];
  }
  const removed = block.text.slice(operation.at, operation.at + operation.length);
  const format = board.formatOfRun(id, operation.at, operation.length);
  return [{ action: "insert", id, at: operation.at, text: removed, ...editFormat(format) }];
}

/**
 * A text's format as an edit carries it, in lists of its own.
 */
function editFormat(format: TextFormat): { marks?: TextMark[]; lines?: LineFormat[] } {
  return {
    ...(format.marks === undefined ? {} : { marks: format.marks.map((mark) => ({ ...mark })) }),
    ...(format.lines === undefined ? {} : { lines: format.lines.map((line) => ({ ...line })) }),
  };
}

/**
 * The edits that undo a mark change (ADR-0121): the mark's value over the run as it was, one
 * edit for each stretch of one value, null where it was off.
 */
function markInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "mark" }>,
): BoardOperation[] {
  const { id, from, to, mark } = operation;
  return board.markRunsOf(id, from, to, mark).map((run) => ({
    action: "mark",
    id,
    from: run.from,
    to: run.to,
    mark,
    value: run.value,
  }));
}

/**
 * The edits that undo a list change (ADR-0121): each line it touches back to its own list and
 * indent, lines side by side that were alike in one edit from the first's start to the last's.
 */
function listInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "list" }>,
): BoardOperation[] {
  const edits: Extract<BoardOperation, { action: "list" }>[] = [];
  for (const line of board.listFormatsOf(operation.id, operation.from, operation.to)) {
    const last = edits.at(-1);
    if (last !== undefined && last.list === line.list && last.indent === line.indent) {
      last.to = line.start;
      continue;
    }
    edits.push({
      action: "list",
      id: operation.id,
      from: line.start,
      to: line.start,
      list: line.list,
      indent: line.indent,
    });
  }
  return edits;
}

/**
 * The edit that undoes a tag edit (ADR-0123): a tag added is removed, a tag renamed, recolored or
 * removed is set back as it read, and a block's tag is put back on or taken off as it was; nothing
 * when the edit changes nothing.
 */
function tagInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "tag" | "tagRemove" | "blockTag" }>,
): BoardOperation[] {
  if (operation.action === "blockTag") {
    const carried = board.carriesTag(operation.id, operation.tag);
    if (carried === undefined || carried === operation.on) return [];
    return [{ action: "blockTag", id: operation.id, tag: operation.tag, on: carried }];
  }
  const id = operation.action === "tag" ? operation.tag.id : operation.id;
  const before = board.tag(id);
  if (before === undefined) return operation.action === "tag" ? [{ action: "tagRemove", id }] : [];
  return [{ action: "tag", tag: before }];
}

/**
 * The edit that undoes a layer edit (ADR-0134): a layer added is removed, a layer changed or
 * removed is set back as it read, and a block is put back on the layer it named; nothing when the
 * edit changes nothing.
 */
function layerInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "layer" | "layerRemove" | "blockLayer" }>,
): BoardOperation[] {
  if (operation.action === "blockLayer") {
    const stored = board.storedLayerOf(operation.id);
    if (stored === undefined || stored === operation.layer) return [];
    return [{ action: "blockLayer", id: operation.id, layer: stored }];
  }
  const id = operation.action === "layer" ? operation.layer.id : operation.id;
  // Default is there whether or not it is stored, so its undo sets it back rather than removing it.
  const before = board.layer(id);
  if (before === undefined) {
    return operation.action === "layer" ? [{ action: "layerRemove", id }] : [];
  }
  return [{ action: "layer", layer: before }];
}

/**
 * The edit that undoes a comment edit (ADR-0192): a thread started is deleted, a thread deleted is
 * put back whole with its writers and times, and a moved pin goes back to where it was. Posting,
 * editing and taking back a message are not undone: a sent message is not taken back by someone
 * else's undo, and its writer edits or deletes it instead.
 */
function commentInverse(board: Board, operation: CommentOperation): BoardOperation[] {
  switch (operation.action) {
    case "comment":
      return [{ action: "commentRemove", id: operation.id }];
    case "commentRestore":
      return [{ action: "commentRemove", id: operation.thread.id }];
    case "commentRemove": {
      const thread = board.comment(operation.id);
      return thread === undefined ? [] : [{ action: "commentRestore", thread }];
    }
    case "commentMove": {
      const thread = board.comment(operation.id);
      return thread === undefined
        ? []
        : [{ action: "commentMove", id: operation.id, anchor: thread.anchor }];
    }
    // Resolving goes back to what the thread was: resolved or open (#209).
    case "commentResolve": {
      const was = board.comment(operation.id)?.resolved !== undefined;
      return was === operation.resolved
        ? []
        : [{ action: "commentResolve", id: operation.id, resolved: was }];
    }
    // Posting, editing, taking back a message and a person's own read state are not undone.
    case "commentReply":
    case "commentEdit":
    case "commentMessageRemove":
    case "commentRead":
    case "commentUnread":
    case "commentReadAll":
      return [];
  }
}

/**
 * The edit that undoes a style change. It reads back only the fields the change touches, never the
 * whole block, so restyling 10,000 blocks reads no text; nothing when it touches none.
 */
function styleInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "style" }>,
): BoardOperation[] {
  const before = board.styleBefore(operation.id, touchedFields(operation.style));
  return Object.keys(before).length === 0
    ? []
    : [{ action: "style", id: operation.id, style: before }];
}

/**
 * The edit that undoes a key change: it puts back the key the item had, or takes the key away
 * when it had none; nothing for an item that does not exist.
 */
function keyInverse(
  board: Board,
  operation: Extract<BoardOperation, { action: "z" }>,
): BoardOperation[] {
  const exists = operation.item === "block"
    ? board.hasBlock(operation.id)
    : board.hasConnector(operation.id);
  if (!exists) return [];
  return [{ ...operation, z: board.zOf(operation.item, operation.id) }];
}

/**
 * The edits that undo a resize of `block`: its size, and for a frame made at a preset, which a
 * resize out of its proportions makes custom (ADR-0090), its preset after its size.
 */
function resizeInverse(block: Block): BoardOperation[] {
  const { id } = block;
  const size: BoardOperation = { action: "resize", id, w: block.w, h: block.h };
  if (block.preset === undefined || block.preset === "custom") return [size];
  return [size, { action: "format", id, preset: block.preset }];
}

/**
 * The edit that sets a frame's options back to what `block` reads for each field `operation`
 * names; nothing for a block that has no frame options, which the board refuses anyway.
 */
function frameInverse(
  block: Block,
  operation: Extract<BoardOperation, { action: "format" }>,
): BoardOperation[] {
  if (block.preset === undefined) return [];
  return [{
    action: "format",
    id: block.id,
    ...(operation.preset === undefined ? {} : { preset: block.preset }),
    ...(operation.contentHidden === undefined ? {} : { contentHidden: block.contentHidden }),
    ...(operation.clip === undefined ? {} : { clip: block.clip }),
  }];
}

/**
 * The fields a style patch names, set or reset. Worked out once per patch: one command styling
 * many blocks hands each the same patch.
 */
function touchedFields(patch: StylePatch): readonly StyleField[] {
  const known = TOUCHED.get(patch);
  if (known !== undefined) return known;
  const fields = STYLE_FIELDS.filter((field) => Object.hasOwn(patch, field));
  TOUCHED.set(patch, fields);
  return fields;
}

/**
 * Each patch's fields, by the patch.
 */
const TOUCHED = new WeakMap<StylePatch, readonly StyleField[]>();
