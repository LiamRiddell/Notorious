/**
 * @module
 * Copying a block's style and pasting it onto others (#127, ADR-0183), as the reference
 * whiteboard's Ctrl+Alt+C and Ctrl+Alt+V and a design tool's copy properties: a copy is the style a
 * block shows, every field its kind declares with the kind's default where it sets none; a paste
 * sets on each block only the fields its kind takes, with values it allows, so a sticky keeps its
 * sixteen colors and a shape's outline goes only to shapes. One paste is one change, so one undo
 * step. A copy from an older or newer build, naming a typeface or a field this build does not know,
 * pastes without it.
 *
 * ```mermaid
 * flowchart LR
 *   SOURCE["The block copied from"] --> COPY["copiedStyle: every field its kind declares"]
 *   COPY --> PASTE["pastePatch per block: the fields its kind takes"]
 *   PASTE --> EDITS["One style edit per block, one change"]
 * ```
 */
import type { Board } from "@notorious/model";
import {
  allowsValue,
  blockDefinition,
  declarationOf,
  readStyle,
  resolveStyle,
} from "@notorious/model/blocks";
import { type BlocksMessage, type BoardOperation, isStyleField } from "@notorious/protocol";
import { CommandError, type RequestAnswer } from "./registry.ts";

/**
 * A style as copied: each field a value, a name, a number or a hex.
 */
export type CopiedStyle = Readonly<Record<string, string | number>>;

/**
 * The style a block of `kind` shows when it stores `stored`: every field its kind declares, the
 * kind's default where it sets none. Empty for a kind this build does not know.
 */
export function copiedStyle(kind: string, stored: unknown): CopiedStyle {
  const definition = blockDefinition(kind);
  if (definition === undefined) return Object.freeze({});
  const resolved = resolveStyle(definition, readStyle(definition, stored));
  const copied: Record<string, string | number> = {};
  for (const [field, value] of Object.entries(resolved)) {
    if (typeof value === "string" || typeof value === "number") copied[field] = value;
  }
  return Object.freeze(copied);
}

/**
 * What a paste sets on a block of `kind`: the copied fields its kind takes, with values it
 * allows; and the fields it leaves out. Nothing is set on a kind this build does not know.
 */
export function pastePatch(
  kind: string,
  style: Readonly<Record<string, unknown>>,
): { readonly patch: CopiedStyle; readonly skipped: readonly string[] } {
  const definition = blockDefinition(kind);
  const patch: Record<string, string | number> = {};
  const skipped: string[] = [];
  for (const field of Object.keys(style)) {
    const value = style[field];
    const declaration = definition === undefined || !isStyleField(field)
      ? undefined
      : declarationOf(definition.style, field);
    const kept = (typeof value === "string" || typeof value === "number") &&
      declaration !== undefined && allowsValue(declaration, value);
    if (kept) patch[field] = value;
    else skipped.push(field);
  }
  return { patch: Object.freeze(patch), skipped: Object.freeze(skipped) };
}

/**
 * The answer to `board.style.copy`: the first block read, its kind and the style it shows, or
 * refused with `missing` when the board has no such block.
 */
export function styleAnswer(id: string, reply: BlocksMessage): RequestAnswer {
  const block = reply.blocks.find((each) => each.id === id);
  if (block === undefined) return { ok: false, code: "missing", message: `no block ${id}` };
  return { ok: true, value: { id, kind: block.kind, style: copiedStyle(block.kind, block.style) } };
}

/**
 * The edits that paste `style` onto blocks `ids`: one style edit per block that takes any of it,
 * none for a block that takes none. Refused whole with `missing` for a block that is not there;
 * a block locked in place, or held by someone else, is refused by the board, by name.
 */
export function planStylePaste(
  board: Board,
  ids: readonly string[],
  style: Readonly<Record<string, unknown>>,
): BoardOperation[] {
  const edits: BoardOperation[] = [];
  for (const id of ids) {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    const { patch } = pastePatch(block.kind, style);
    if (Object.keys(patch).length > 0) edits.push({ action: "style", id, style: patch });
  }
  return edits;
}
