/**
 * @module
 * The type size of the selection (#217): what a size typed in the size box reads as, the sizes a
 * selected block would outgrow, the step Ctrl+Shift+. and Ctrl+Shift+, take, and the size a
 * corner resize scales a fixed size to. Shared by the board controller and the story harness, so
 * a story steps the size exactly as the app does.
 *
 * ```mermaid
 * flowchart LR
 *   TYPED["Typed: 18, auto, abc"] --> READ["readFontSize: a size, auto or refused"]
 *   KEYS["Ctrl+Shift+. or ,"] --> STEP["fontSizeStepCall: the next size"] --> STYLE["board.block.style"]
 *   MENU["The size menu"] --> OVER["outgrownBy: the blocks a size overflows"]
 * ```
 */
import type { SceneBlock } from "@notorious/canvas";
import { blockDefinition, declarationOf } from "@notorious/model/blocks";
import { fontSizeStep, selectionValue } from "./styleSections.ts";
import { viewOf } from "../registry.ts";
import type { MenuRow } from "./contract.ts";
import type { CommandCall } from "../../edits.ts";

/**
 * The smallest and largest type size the size box sets, as the kinds that take a size declare.
 */
export const FONT_SIZE_RANGE = Object.freeze({ min: 8, max: 288 });

/**
 * The longest text the size box reads; anything longer is no size.
 */
const MAX_TYPED = 12;

/**
 * A size typed in the size box: a number, to a tenth, held from 8 to 288; `auto` (in any case)
 * where the item takes Auto; null for anything else, which the box refuses where it is (`abc`,
 * `NaN`, `-1`, `12px`, a megabyte of text, `auto` where there is no Auto).
 */
export function readFontSize(text: unknown, auto: boolean): number | "auto" | null {
  if (typeof text !== "string" || text.length > MAX_TYPED) return null;
  const typed = text.trim();
  if (/^auto$/i.test(typed)) return auto ? "auto" : null;
  if (!/^[0-9]{1,6}(\.[0-9]+)?$/.test(typed)) return null;
  const size = Math.round(Number(typed) * 10) / 10;
  if (!Number.isFinite(size)) return null;
  return Math.min(FONT_SIZE_RANGE.max, Math.max(FONT_SIZE_RANGE.min, size));
}

/**
 * Whether a block's kind takes a type size.
 */
function takesSize(block: SceneBlock): boolean {
  const definition = blockDefinition(block.kind);
  return definition !== undefined && declarationOf(definition.style, "fontSize") !== undefined;
}

/**
 * The call that steps the type size of the blocks of `blocks` that take one, unlocked, one size
 * up or down from the size they share (from 14 when they differ or are Auto); null when none
 * takes a size or no size lies past the end.
 */
export function fontSizeStepCall(
  blocks: readonly SceneBlock[],
  step: "up" | "down",
): CommandCall | null {
  const sized = blocks.filter((block) => takesSize(block) && !block.locked);
  if (sized.length === 0) return null;
  const next = fontSizeStep(selectionValue(sized, "fontSize"), step === "up" ? 1 : -1);
  if (next === null) return null;
  const ids = sized.map((block) => block.id);
  return { command: "board.block.style", input: { ids, patch: { fontSize: next } } };
}

/**
 * What stepping the selection's size reads and runs.
 */
export interface FontSizePorts {
  selection(): readonly string[];
  block(id: string): SceneBlock | undefined;
  run(calls: readonly CommandCall[]): Promise<boolean>;
}

/**
 * Steps the selection's type size one size up or down as one change; nothing when no selected
 * block takes a size.
 */
export async function stepSelectionFontSize(
  ports: FontSizePorts,
  step: "up" | "down",
): Promise<void> {
  const blocks = ports.selection().flatMap((id) => ports.block(id) ?? []);
  const call = fontSizeStepCall(blocks, step);
  if (call !== null) await ports.run([call]);
}

/**
 * The most blocks the size menu checks against a size: a selection larger than this is checked
 * on its first ones, so opening the menu never stalls.
 */
export const MAX_SIZE_CHECKS = 500;

/**
 * The selected blocks whose text would overflow them at `size`: those of a kind whose box keeps
 * its size (a sticky) whose text does not fit at it. Checks at most MAX_SIZE_CHECKS of them.
 */
export function outgrownBy(blocks: readonly SceneBlock[], size: number): SceneBlock[] {
  const kept = blocks.flatMap((block) => {
    const fits = viewOf(block.kind)?.fitsAtSize;
    return fits === undefined ? [] : [{ block, fits }];
  }).slice(0, MAX_SIZE_CHECKS);
  return kept.filter(({ block, fits }) => !fits(block, size)).map(({ block }) => block);
}

/**
 * How a block is named in a dimmed size's reason: its first words, in quotes, or "an empty
 * sticky".
 */
export function blockWords(block: SceneBlock): string {
  const text = `${block.title} ${block.text}`.replace(/\s+/g, " ").trim();
  if (text === "") return `an empty ${blockDefinition(block.kind)?.noun.bare ?? "block"}`;
  const words = [...text];
  return `“${words.length > 24 ? `${words.slice(0, 23).join("")}…` : text}”`;
}

/**
 * Why a size is dimmed: the blocks it would overflow, two named and the rest counted; null for
 * a size every selected block takes.
 */
export function outgrownReason(blocks: readonly SceneBlock[], size: number): string | null {
  const outgrown = outgrownBy(blocks, size);
  if (outgrown.length === 0) return null;
  const named = outgrown.slice(0, 2).map(blockWords);
  const rest = outgrown.length - named.length;
  return `Too big for ${named.join(" and ")}${rest > 0 ? ` and ${rest} more` : ""}`;
}

/**
 * The size rows of a folded Font size list with the sizes the selected stickies would outgrow
 * dimmed and the reason under each, the same as the bar's own size menu (#217, #3417). A row
 * that is no size (Auto) and a size every block takes pass through.
 */
export function dimOutgrownSizes(
  rows: readonly MenuRow[],
  blocks: readonly SceneBlock[],
): MenuRow[] {
  const prefix = "fontSize.";
  return rows.map((row) => {
    const size = row.id.startsWith(prefix) ? Number(row.id.slice(prefix.length)) : Number.NaN;
    if (!Number.isFinite(size)) return row;
    const reason = outgrownReason(blocks, size);
    return reason === null ? row : { ...row, disabled: reason };
  });
}
