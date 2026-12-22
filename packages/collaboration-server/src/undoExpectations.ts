/**
 * @module
 * What an undo expects to find before it sets fields back (#475). An undo entry's field edits
 * set a block back whole: a move puts it where it was, a rename puts the old title back. When
 * someone else has changed that field since, setting it back would quietly throw their change
 * away. So when a change is recorded, the entry keeps what each field it would set back reads
 * just after the change; when the entry is undone, an edit whose field no longer reads that
 * is left out, and the rest of the entry is undone. Comparing values, not authors, means a
 * field someone moved away and back again is still undone.
 *
 * Text edits are not checked here: they are moved past the typing done since (textRebase.ts).
 *
 * ```mermaid
 * flowchart LR
 *   CHANGE["A change is applied"] -->|"read each field<br/>its undo sets back"| EXPECT["Expected values"]
 *   EXPECT --> TAKE["Undo"]
 *   TAKE -->|"field still reads it"| KEEP["Set it back"]
 *   TAKE -->|"someone changed it"| SKIP["Leave it, keep their change"]
 * ```
 */
import type { BlockField, Board } from "@notorious/model";
import { rowCell } from "@notorious/model/blocks";
import {
  type BoardOperation,
  type CommentOperation,
  CONNECTOR_STYLE_FIELDS,
  isCommentOperation,
  pulse,
  type StyleField,
  type StylePatch,
} from "@notorious/protocol";

/**
 * A field's value as the board stores it, or undefined when the item is gone.
 */
export type FieldValue = string | number | boolean | null | undefined;

/**
 * What each field an entry sets back read just after the change, by `fieldKey`.
 */
export type Expectations = ReadonlyMap<string, FieldValue>;

/**
 * No expectations: an entry recorded with these is undone whole, as before #475.
 */
export const NO_EXPECTATIONS: Expectations = new Map();

/**
 * The fields of a block each field edit sets.
 */
const BLOCK_FIELDS_OF: Readonly<Record<string, readonly BlockField[]>> = {
  move: ["x", "y"],
  resize: ["w", "h"],
  title: ["title"],
  collapse: ["collapsed"],
  parent: ["parent"],
  target: ["target"],
  rotate: ["rotation"],
  link: ["href"],
  fold: ["folded"],
  frameOrder: ["frameOrder"],
};

/**
 * The frame options a `format` edit names (ADR-0090), each a field of its own.
 */
const FRAME_FIELDS = Object.freeze(["preset", "contentHidden", "clip"] as const);

/**
 * The flags a `flip` edit names (ADR-0218), each a field of its own.
 */
const FLIP_FIELDS = Object.freeze(["flipX", "flipY"] as const);

/**
 * The key a field is kept under: the item, then the field. A newline cannot appear in an id.
 */
export function fieldKey(id: string, field: string): string {
  return `${id}\n${field}`;
}

/**
 * What a tag or layer edit of the board sets, read as one value under an id no item has, or null
 * for any other edit: a tag (ADR-0123) or a layer (ADR-0134), so an undo leaves one someone else
 * renamed or changed since.
 */
function readBoardWide(
  board: Board,
  operation: BoardOperation,
): Array<readonly [string, FieldValue]> | null {
  if (operation.action === "tag" || operation.action === "tagRemove") {
    const id = operation.action === "tag" ? operation.tag.id : operation.id;
    const tag = board.tag(id);
    return [[fieldKey("", `tag.${id}`), tag === undefined ? null : JSON.stringify(tag)]];
  }
  if (operation.action === "layer" || operation.action === "layerRemove") {
    const id = operation.action === "layer" ? operation.layer.id : operation.id;
    const layer = board.layer(id);
    return [[fieldKey("", `layer.${id}`), layer === undefined ? null : JSON.stringify(layer)]];
  }
  return null;
}

/**
 * The one part of a table a `tableEdit` edit sets, read as one value (ADR-0331): a cell, a column, a
 * row's place, its files or the view. An undo leaves a part someone else changed since as they
 * left it, so undoing a cell never throws away what another writer typed there.
 */
function readTablePart(
  board: Board,
  operation: Extract<BoardOperation, { action: "tableEdit" }>,
): Array<readonly [string, FieldValue]> {
  const { id, edit } = operation;
  const table = board.block(id)?.table;
  const row = (rowId: string) => table?.rows.find((each) => each.id === rowId);
  // Each change is read as the one value it sets, under a key naming its part.
  switch (edit.change) {
    case "cell": {
      // Read as the row's own cell, so a column named like an inherited property reads empty.
      const held = row(edit.row);
      const value = held === undefined ? "" : rowCell(held, edit.column);
      return [[fieldKey(id, `table.cell.${edit.row}.${edit.column}`), value === "" ? null : value]];
    }
    case "column":
    case "columnRemove": {
      const named = edit.change === "column" ? edit.column.id : edit.column;
      const column = table?.columns.find((each) => each.id === named);
      return [[
        fieldKey(id, `table.column.${named}`),
        column === undefined ? null : JSON.stringify(column),
      ]];
    }
    case "row":
    case "rowRemove":
      return [[fieldKey(id, `table.row.${edit.row}`), row(edit.row)?.order ?? null]];
    case "files": {
      const files = row(edit.row)?.files;
      return [[fieldKey(id, `table.files.${edit.row}`), JSON.stringify(files ?? [])]];
    }
    case "view":
      return [[fieldKey(id, "table.view"), JSON.stringify(table?.view ?? {})]];
  }
}

/**
 * A connector's waypoints are one value, so an undo leaves a bend someone else made since.
 */
function readWaypointsField(board: Board, id: string): Array<readonly [string, FieldValue]> {
  const points = board.connector(id)?.waypoints;
  return [[fieldKey(id, "waypoints"), points === undefined ? null : JSON.stringify(points)]];
}

/**
 * What an edit that sets one value outside a block's own fields reads now, or null for any other
 * edit. The start view is the board's, under an id no item has, read as one value (ADR-0088), so
 * an undo leaves a start view someone else set since; the background is read the same way (#222,
 * ADR-0253). A conversion reads the kind (#173), so it is
 * undone only while the block is still the kind it was converted to.
 */
function readSingleValue(
  board: Board,
  operation: BoardOperation,
): Array<readonly [string, FieldValue]> | null {
  if (operation.action === "tableEdit") return readTablePart(board, operation);
  if (operation.action === "convert") {
    return [[fieldKey(operation.id, "kind"), board.kindOf(operation.id)]];
  }
  if (operation.action === "background") {
    return [[fieldKey("", "background"), board.background()]];
  }
  if (operation.action !== "startView") return null;
  const rect = board.startView();
  return [[fieldKey("", "startView"), rect === null ? null : JSON.stringify(rect)]];
}

/**
 * The fields `operation` sets and what each reads on `board` now, or an empty list for an edit
 * that sets no field (an addition, a removal, a connector drawn or removed, a text edit). A
 * reconnect sets the end it moves, read as one value. The start view is the board's, under an id
 * no item has, read as one value (ADR-0088), so an undo leaves a start view someone else set since.
 */
export function readFields(
  board: Board,
  operation: BoardOperation,
): Array<readonly [string, FieldValue]> {
  if (operation.action === "lock") {
    if (operation.item === "connector") {
      return [[
        fieldKey(operation.id, "connector.locked"),
        board.connectorLockOf(operation.id)?.locked,
      ]];
    }
    return [[fieldKey(operation.id, "locked"), board.isLocked(operation.id)]];
  }
  if (operation.action === "z") {
    const exists = operation.item === "block"
      ? board.hasBlock(operation.id)
      : board.hasConnector(operation.id);
    const z = exists ? board.zOf(operation.item, operation.id) : undefined;
    return [[fieldKey(operation.id, `z.${operation.item}`), z]];
  }
  if (operation.action === "style") return readStyle(board, operation.id, operation.style);
  const single = readSingleValue(board, operation);
  if (single !== null) return single;
  if (operation.action === "reconnect") {
    return [[fieldKey(operation.id, `connector.${operation.end}`), readEnd(board, operation)]];
  }
  const boardWide = readBoardWide(board, operation);
  if (boardWide !== null) return boardWide;
  if (operation.action === "blockTag") {
    const key = fieldKey(operation.id, `tag.${operation.tag}`);
    return [[key, board.carriesTag(operation.id, operation.tag)]];
  }
  // A block's layer is read as the id it names (ADR-0134), so an undo leaves a block someone else
  // moved on since.
  if (operation.action === "blockLayer") {
    return [[fieldKey(operation.id, "layer"), board.storedLayerOf(operation.id)]];
  }
  if (isCommentOperation(operation)) return readComment(board, operation);
  if (operation.action === "format" || operation.action === "flip") {
    return readFormat(board, operation);
  }
  // A picture is read as one value, so an undo leaves a picture someone else replaced or cropped
  // since as they left it (ADR-0124).
  if (operation.action === "picture") {
    const image = board.block(operation.id)?.image;
    return [[fieldKey(operation.id, "image"), image === undefined ? null : JSON.stringify(image)]];
  }
  if (operation.action === "line") return readLine(board, operation);
  if (operation.action === "label") return readLabel(board, operation);
  if (operation.action === "waypoints") return readWaypointsField(board, operation.id);
  // A reversal sets both ends at once, read as one value, so an undo leaves a connector someone
  // else has reversed or reconnected since as they left it.
  if (operation.action === "reverse") {
    return [[fieldKey(operation.id, "connector.ends"), readEnds(board, operation.id)]];
  }
  // Every other field edit sets the block fields its action names.
  const fields = Object.hasOwn(BLOCK_FIELDS_OF, operation.action)
    ? BLOCK_FIELDS_OF[operation.action]
    : undefined;
  if (fields === undefined || !("id" in operation)) return [];
  const { id } = operation;
  return fields.map((field) => [fieldKey(id, field), board.fieldOf(id, field)] as const);
}

/**
 * What an undo of a comment edit expects (ADR-0192): a thread to delete reads as its anchor and
 * its messages, so an undo of starting a thread leaves one someone has replied to or moved since,
 * and a pin to move back reads as its anchor. A thread put back reads nothing: if its id is in use
 * the board refuses it by name.
 */
function readComment(
  board: Board,
  operation: CommentOperation,
): Array<readonly [string, FieldValue]> {
  if (operation.action === "commentRemove" || operation.action === "commentMove") {
    const thread = board.comment(operation.id);
    const value = thread === undefined
      ? undefined
      : operation.action === "commentMove"
      ? JSON.stringify(thread.anchor)
      : JSON.stringify([thread.anchor, thread.messages.map((message) => message.id)]);
    return [[fieldKey(operation.id, `comment.${operation.action}`), value]];
  }
  if (operation.action === "commentResolve") {
    // A resolution undone reads as who made it and when, so a reopening and a new resolution
    // since leave it alone.
    const resolved = board.comment(operation.id)?.resolved;
    const value = resolved === undefined ? undefined : JSON.stringify(resolved);
    return [[fieldKey(operation.id, "comment.commentResolve"), value]];
  }
  return [];
}

/**
 * The label a `label` edit names as one value (ADR-0176), or null when it has none, so an undo
 * leaves a label someone else has changed since as they left it.
 */
function readLabel(
  board: Board,
  operation: Extract<BoardOperation, { action: "label" }>,
): Array<readonly [string, FieldValue]> {
  const { id, label } = operation;
  const read = board.connector(id)?.labels?.find((each) => each.id === label);
  return [[fieldKey(id, `label.${label}`), read === undefined ? null : JSON.stringify(read)]];
}

/**
 * Each frame option a `format` edit names (ADR-0090), or each flag a `flip` edit names
 * (ADR-0218), and what it reads now, so an undo leaves a flag someone else set since.
 */
function readFormat(
  board: Board,
  operation: Extract<BoardOperation, { action: "format" | "flip" }>,
): Array<readonly [string, FieldValue]> {
  const { id } = operation;
  if (operation.action === "flip") {
    return FLIP_FIELDS.filter((field) => operation[field] !== undefined)
      .map((field) => [fieldKey(id, field), board.fieldOf(id, field)] as const);
  }
  return FRAME_FIELDS.filter((field) => operation[field] !== undefined)
    .map((field) => [fieldKey(id, field), board.fieldOf(id, field)] as const);
}

/**
 * Each connector style field a `line` edit names and what it stores now (ADR-0100), or undefined
 * when the connector is gone.
 */
function readLine(
  board: Board,
  operation: Extract<BoardOperation, { action: "line" }>,
): Array<readonly [string, FieldValue]> {
  const { id } = operation;
  return CONNECTOR_STYLE_FIELDS.filter((field) => Object.hasOwn(operation.style, field))
    .map((field) => [fieldKey(id, `line.${field}`), board.connectorStyleField(id, field)] as const);
}

/**
 * Both of a connector's ends as one field value, or undefined when it is gone.
 */
function readEnds(board: Board, id: string): FieldValue {
  const connector = board.connector(id);
  if (connector === undefined) return undefined;
  const { from, to, fromAnchor, toAnchor } = connector;
  return JSON.stringify([from, fromAnchor, to, toAnchor]);
}

/**
 * A connector end as one field value: its block and its anchor, so an undo of a reconnect leaves
 * an end someone else has moved since where they put it. Undefined when the connector is gone.
 */
function readEnd(board: Board, operation: { id: string; end: "from" | "to" }): FieldValue {
  const connector = board.connector(operation.id);
  if (connector === undefined) return undefined;
  const anchor = operation.end === "from" ? connector.fromAnchor : connector.toAnchor;
  const place = typeof anchor === "string" ? anchor : `${anchor.x},${anchor.y}`;
  return `${connector[operation.end]}
${place}`;
}

/**
 * Each style field a patch names and what it reads now.
 */
function readStyle(
  board: Board,
  id: string,
  patch: Readonly<Partial<Record<StyleField, unknown>>>,
): Array<readonly [string, FieldValue]> {
  const fields = styleFieldsOf(patch);
  if (!board.hasBlock(id)) {
    return fields.map((field) => [fieldKey(id, `style.${field}`), undefined]);
  }
  const now: Readonly<Partial<Record<StyleField, unknown>>> = board.styleBefore(id, fields);
  return fields.map((field) => [fieldKey(id, `style.${field}`), plain(now[field])]);
}

/**
 * The style fields a patch names, set or reset.
 */
function styleFieldsOf(patch: Readonly<Partial<Record<StyleField, unknown>>>): StyleField[] {
  const fields: StyleField[] = [];
  for (const field of Object.keys(patch)) if (isStyleField(patch, field)) fields.push(field);
  return fields;
}

/**
 * True when `field` is a key of `patch`, narrowing it to a style field.
 */
function isStyleField(
  patch: Readonly<Partial<Record<StyleField, unknown>>>,
  field: string,
): field is StyleField {
  return Object.hasOwn(patch, field);
}

/**
 * A stored value as a field value: anything but a string, a number or a boolean reads as null.
 */
function plain(value: unknown): FieldValue {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? value
    : null;
}

/**
 * What every field `operations` set back reads on `board` now: called just after a change, with
 * the change's undo edits, it is what the undo will expect. A field named twice keeps one value,
 * since both readings are taken at once.
 */
export function expectationsOf(board: Board, operations: readonly BoardOperation[]): Expectations {
  const expected = new Map<string, FieldValue>();
  for (const operation of operations) {
    pulse();
    for (const [key, value] of readFields(board, operation)) expected.set(key, value);
  }
  return expected;
}

/**
 * True when a field may be set back: no expectation was kept for it, the item is gone (the edit
 * is then refused as `missing`, as before), or it still reads what was expected.
 */
function unchanged(expected: Expectations, key: string, now: FieldValue): boolean {
  if (!expected.has(key) || now === undefined) return true;
  return expected.get(key) === now;
}

/**
 * The edits of an entry that set back only fields nobody else has changed since: a field edit
 * whose field reads something else now is left out, and a style edit keeps only its unchanged
 * fields. Every other edit is kept as it is.
 */
export function keepUnchanged(
  board: Board,
  operations: readonly BoardOperation[],
  expected: Expectations,
): BoardOperation[] {
  return settleUndo(board, operations, expected).kept;
}

/**
 * An entry's edits split as `keepUnchanged` splits them: the edits kept, and the items whose
 * edits were left out in whole or in part because someone else has changed the field since, so
 * the writer can be told whose change was kept (#196).
 */
export function settleUndo(
  board: Board,
  operations: readonly BoardOperation[],
  expected: Expectations,
): { readonly kept: BoardOperation[]; readonly overruled: readonly string[] } {
  if (expected.size === 0) return { kept: [...operations], overruled: [] };
  const kept: BoardOperation[] = [];
  const overruled = new Set<string>();
  for (const operation of operations) {
    if (operation.action === "style") {
      const style = unchangedStyle(board, operation.id, operation.style, expected);
      const left = Object.keys(style).length;
      if (left > 0) kept.push({ ...operation, style });
      if (left < Object.keys(operation.style).length) overruled.add(operation.id);
      continue;
    }
    const readings = readFields(board, operation);
    if (readings.every(([key, now]) => unchanged(expected, key, now))) kept.push(operation);
    else if ("id" in operation && !isCommentOperation(operation)) overruled.add(operation.id);
  }
  return { kept, overruled: [...overruled] };
}

/**
 * The part of a style patch whose fields still read what was expected.
 */
function unchangedStyle(
  board: Board,
  id: string,
  patch: StylePatch,
  expected: Expectations,
): StylePatch {
  const readings = new Map(readStyle(board, id, patch));
  const style: StylePatch = { ...patch };
  for (const field of styleFieldsOf(patch)) {
    const key = fieldKey(id, `style.${field}`);
    if (!unchanged(expected, key, readings.get(key))) delete style[field];
  }
  return style;
}
