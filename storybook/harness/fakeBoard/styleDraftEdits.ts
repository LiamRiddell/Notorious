/**
 * @module
 *
 * The style and text edits of a command run on a draft: styles, pasted styles, sticky notes, names, formatting and what a run only touches.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { type Point, type SceneBlock } from "@notorious/canvas";
import { pastePatch } from "@notorious/commands";
import {
  blockDefinition,
  isStyleField,
  readStyle,
  STICKY_SHAPE_RATIOS,
  STICKY_SHAPES,
  STICKY_SIZE_NAMES,
  stickyShapeOfSize,
  stickySize,
} from "@notorious/model/blocks";
import { type CommandCall } from "../../../packages/app/src/edits.ts";
import {
  deletedLines,
  deletedMarks,
  formattedWhole,
  insertedLines,
  insertedMarks,
} from "../fakeMarks.ts";
import type { CommandDraft } from "./commandDraft.ts";
import { changeBlock } from "./blockDraftEdits.ts";

/**
 * The most blocks one `board.block.style` restyles, as the core takes it.
 */
const MAX_STYLED = 10_000;

/**
 * Restyles every block `ids` names with `patch`, as `board.block.style` does in the core: all or
 * none, refused when an id is missing or named twice, or when a block's kind does not take a
 * field or a value (each read through the kind, as the core reads it).
 */
export function styleInDraft(
  draft: CommandDraft,
  ids: unknown,
  patch: unknown,
): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_STYLED) {
    return "not ids";
  }
  if (new Set(ids).size !== ids.length) return "an id named twice";
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    return "not a patch";
  }
  const fields = Object.keys(patch);
  if (!fields.every(isStyleField)) return "not a style field";
  // What the patch sets, apart from what it resets, so the kind can read the values it sets.
  const setPart = Object.fromEntries(
    fields.filter((field) => Reflect.get(patch, field) !== null)
      .map((field) => [field, Reflect.get(patch, field)]),
  );
  const reset = fields.filter((field) => Reflect.get(patch, field) === null);
  for (const id of ids) {
    const refusal = changeBlock(
      draft,
      id,
      (block) => restyled(block, setPart, reset),
    );
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/**
 * Pastes a style onto every block `ids` names, as `board.style.paste` does in the core (#127):
 * all or none, refused when a block is missing, each block taking only the fields its kind takes.
 */
export function pasteStyleInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const ids = input["ids"];
  const style = input["style"];
  if (!Array.isArray(ids) || typeof style !== "object" || style === null) {
    return "not a paste";
  }
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    const { patch } = pastePatch(block.kind, { ...style });
    if (Object.keys(patch).length === 0) continue;
    const refusal = styleInDraft(draft, [id], patch);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/**
 * Gives every sticky `ids` names the shape `shape`, as `board.sticky.shape` does in the core
 * (#116): all or none, refused when a block is missing or is not a sticky; each keeps its height
 * and its middle, its width its height times the shape's ratio.
 */
export function stickyShapeInDraft(
  draft: CommandDraft,
  ids: unknown,
  shape: unknown,
): string | undefined {
  if (!Array.isArray(ids)) return "not ids";
  const named = STICKY_SHAPES.find((each) => each === shape);
  if (named === undefined) return "not a sticky shape";
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    if (block.kind !== STICKY.kind) return "not a sticky";
  }
  const styled = styleInDraft(draft, ids, { stickyShape: named });
  if (styled !== undefined) return styled;
  for (const id of ids) {
    changeBlock(draft, id, (block) => {
      const w = Math.round(block.h * STICKY_SHAPE_RATIOS[named] * 100) / 100;
      return {
        ...block,
        x: Math.round((block.x + (block.w - w) / 2) * 100) / 100,
        w,
      };
    });
  }
  return undefined;
}

/**
 * Sets every sticky `ids` names to the size `size` for its shape about its middle, as
 * `board.sticky.size` does in the core (#43): other kinds left out, refused when none is a
 * sticky or a block is missing; a fixed type size scaled with it.
 */
export function stickySizeInDraft(
  draft: CommandDraft,
  ids: unknown,
  size: unknown,
): string | undefined {
  if (!Array.isArray(ids)) return "not ids";
  const named = STICKY_SIZE_NAMES.find((each) => each === size);
  if (named === undefined) return "not a sticky size";
  const stickies = ids.filter((id) => draft.blocks.get(String(id))?.kind === STICKY.kind);
  if (ids.some((id) => typeof id !== "string" || !draft.blocks.has(id))) {
    return "no such block";
  }
  if (stickies.length === 0) return "bad_block";
  // Each sticky to the size of its shape about its middle, a fixed type size scaled with it.
  for (const id of stickies) {
    changeBlock(draft, id, (block) => {
      const shape = readStyle(STICKY, block.style).stickyShape ??
        stickyShapeOfSize(block);
      const to = stickySize(shape, named);
      const font = readStyle(STICKY, block.style).fontSize;
      const style = typeof font === "number" && block.h > 0
        ? readStyle(STICKY, {
          ...block.style,
          fontSize: Math.min(
            288,
            Math.max(8, Math.round(font * to.h / block.h * 10) / 10),
          ),
        })
        : block.style;
      return {
        ...block,
        x: Math.round((block.x + (block.w - to.w) / 2) * 100) / 100,
        y: Math.round((block.y + (block.h - to.h) / 2) * 100) / 100,
        w: to.w,
        h: to.h,
        style,
      };
    });
  }
  return undefined;
}

/**
 * A block with `setPart` laid over its style and `reset` taken out, or why its kind refuses it.
 */
function restyled(
  block: SceneBlock,
  setPart: Readonly<Record<string, unknown>>,
  reset: readonly string[],
): SceneBlock | string {
  const definition = blockDefinition(block.kind);
  if (definition === undefined) return "a block that takes no style";
  const read = readStyle(definition, setPart);
  if (Object.keys(read).length !== Object.keys(setPart).length) {
    return "bad_style";
  }
  const kept = Object.fromEntries(
    Object.entries(block.style).filter(([field]) => !reset.includes(field)),
  );
  return { ...block, style: readStyle(definition, { ...kept, ...read }) };
}

/**
 * A block with a new title, or why the title is refused: text of at most 500 characters, as
 * the core takes it.
 */
export function renamed(block: SceneBlock, title: unknown): SceneBlock | string {
  if (typeof title !== "string" || title.length > 500) return "not a title";
  return { ...block, title };
}

/**
 * A block with text inserted or deleted at a position, or why the edit is refused: a whole
 * position inside the text and, for a deletion, a length that stays inside it.
 */
export function editedText(block: SceneBlock, call: CommandCall): SceneBlock | string {
  const { at, text, length } = call.input;
  const inside = (value: unknown, limit: number): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 &&
    value <= limit;
  if (!inside(at, block.text.length)) return "not a position";
  if (call.command === "board.text.insert") {
    if (typeof text !== "string") return "not text";
    // Its marks and list lines move with the text as the board's do, and the marks and lines it
    // names go on it exactly (#170).
    const marked = insertedMarks(block, at, text.length, call.input["marks"]);
    if (typeof marked === "string") return marked;
    const listed = insertedLines(marked, at, text, call.input["lines"]);
    if (typeof listed === "string") return listed;
    return {
      ...listed,
      text: block.text.slice(0, at) + text + block.text.slice(at),
    };
  }
  if (!inside(length, block.text.length - at)) return "not a length";
  return {
    ...deletedLines(deletedMarks(block, at, length), at, length),
    text: block.text.slice(0, at) + block.text.slice(at + length),
  };
}

/**
 * Sets one mark over the whole text of each block `ids` names that takes it, as
 * `board.blocks.format` does (#170), or answers why the board refuses: a block that is not there,
 * or none that takes the mark.
 */
export function formatInDraft(
  draft: CommandDraft,
  ids: unknown,
  mark: unknown,
  value: unknown,
): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return "no blocks";
  let changed = 0;
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    const formatted = formattedWhole(block, mark, value);
    if (typeof formatted === "string") return formatted;
    if (formatted === block) continue;
    changed += 1;
    const refused = changeBlock(draft, id, () => formatted);
    if (refused !== undefined) return refused;
  }
  return changed === 0 ? "bad_block" : undefined;
}

/**
 * Whether every call of a run removes a block: what an edit leaving a text block empty sends.
 */
export function removesOnly(calls: readonly CommandCall[]): boolean {
  return calls.every((call) => call.command === "board.block.remove");
}

/**
 * Whether every call of a run only edits text, its marks and a table's cells included: what an
 * edit session sends (#1409).
 */
export function editsTextOnly(calls: readonly CommandCall[]): boolean {
  const text = [
    "board.text.insert",
    "board.text.delete",
    "board.text.format",
    "board.text.list",
    "board.text.check",
    "board.block.rename",
    "board.table.cells.set",
  ];
  return calls.every((call) => text.includes(call.command));
}

/**
 * Where a run's moves take each block, by id, so a locked card its frame carries is let through.
 */
export function movesOf(calls: readonly CommandCall[]): Map<string, Point> {
  const moves = new Map<string, Point>();
  for (const call of calls) {
    const { id, x, y } = call.input;
    if (call.command !== "board.block.move" || typeof id !== "string") continue;
    if (typeof x === "number" && typeof y === "number") moves.set(id, { x, y });
  }
  return moves;
}
