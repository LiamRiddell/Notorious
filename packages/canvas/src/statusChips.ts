/**
 * @module
 * The status chip a selected block carries (#1898, blocks K12): a small word in a pill inside the
 * block's bottom start corner, the same size on screen at every zoom, drawn on the overlay while
 * the block is selected. A kind asks for one with `statusChip` in its drawing (an image with no
 * alt text asks for "Alt"). The chip is a mark, not a control: a press on it reaches the block.
 * It sits inside the corner, never outside the block's bounds, and only on a block wide enough on
 * screen to hold it.
 */
import type { Camera, Rect } from "./camera.ts";
import { BLOCK_CHIP_HEIGHT } from "./blockChip.ts";

/**
 * A chip to draw: the block's box on the board and the word the chip says.
 */
export interface StatusChip {
  readonly rect: Rect;
  readonly text: string;
}

/**
 * The colors and font a chip is drawn in, as CSS: its ground, its ink and its mono font.
 */
export interface StatusChipLook {
  readonly fill: string;
  readonly ink: string;
  readonly font: string;
}

/**
 * A chip's height on screen in pixels, `block-chip-height`.
 */
export const STATUS_CHIP_HEIGHT = BLOCK_CHIP_HEIGHT;

/**
 * The room inside the block's corner, in pixels, `space-1`.
 */
export const STATUS_CHIP_GAP = 4;

/**
 * The room either side of the word, in pixels, `space-2`.
 */
export const STATUS_CHIP_PADDING = 8;

/**
 * The size of the word's type in pixels, `text-mono-small`, and the width of one of its characters
 * as a share of that size (a monospace face is as wide as it is regular).
 */
export const STATUS_CHIP_TEXT = 12;
const MONO_ADVANCE = 0.6;

/**
 * The most chips one frame draws: a selection larger than this shows them on its first blocks.
 */
export const MAX_STATUS_CHIPS = 20;

/**
 * How wide a chip saying `text` is, in pixels, worked out without measuring it.
 */
export function statusChipWidth(text: string): number {
  return Math.ceil([...text].length * STATUS_CHIP_TEXT * MONO_ADVANCE) + STATUS_CHIP_PADDING * 2;
}

/**
 * Where a chip is drawn in screen pixels, inside its block's bottom start corner, or null when the
 * block is too small on screen to hold it with its gap each side.
 */
export function statusChipRect(chip: StatusChip, camera: Camera): Rect | null {
  const width = statusChipWidth(chip.text);
  const left = (chip.rect.x - camera.x) * camera.zoom;
  const bottom = (chip.rect.y + chip.rect.h - camera.y) * camera.zoom;
  const room = chip.rect.w * camera.zoom;
  if (!Number.isFinite(left) || !Number.isFinite(bottom) || room < width + STATUS_CHIP_GAP * 2) {
    return null;
  }
  if (chip.rect.h * camera.zoom < STATUS_CHIP_HEIGHT + STATUS_CHIP_GAP * 2) return null;
  return {
    x: Math.round(left + STATUS_CHIP_GAP),
    y: Math.round(bottom - STATUS_CHIP_GAP - STATUS_CHIP_HEIGHT),
    w: width,
    h: STATUS_CHIP_HEIGHT,
  };
}

/**
 * Draws each chip: a fully rounded pill in the look's ground with its word in the look's ink.
 */
export function drawStatusChips(
  context: CanvasRenderingContext2D,
  chips: readonly StatusChip[],
  look: StatusChipLook,
  camera: Camera,
): void {
  if (chips.length === 0) return;
  context.font = `${STATUS_CHIP_TEXT}px ${look.font}`;
  context.textBaseline = "middle";
  context.textAlign = "left";
  for (const chip of chips) {
    const box = statusChipRect(chip, camera);
    if (box === null) continue;
    context.beginPath();
    context.roundRect(box.x, box.y, box.w, box.h, box.h / 2);
    context.fillStyle = look.fill;
    context.fill();
    context.fillStyle = look.ink;
    context.fillText(chip.text, box.x + STATUS_CHIP_PADDING, box.y + box.h / 2 + 0.5);
  }
}

/**
 * What the chips of a frame are made from: the selected blocks, whether the board is still (no edit
 * open and no gesture moving the selection), where each is drawn and the word its kind asks for.
 */
export interface ChipSource {
  readonly selection: readonly string[];
  readonly still: boolean;
  rect(id: string): Rect | undefined;
  chip(id: string): string | null;
}

/**
 * The chips of the selected blocks whose kind asks for one, at most `MAX_STATUS_CHIPS`, none while
 * an edit is open or a gesture moves the selection.
 */
export function selectedChips(source: ChipSource): readonly StatusChip[] {
  const chips: StatusChip[] = [];
  if (!source.still) return chips;
  for (const id of source.selection) {
    if (chips.length >= MAX_STATUS_CHIPS) break;
    const text = source.chip(id);
    const rect = text === null ? undefined : source.rect(id);
    if (text !== null && rect !== undefined) chips.push({ rect, text });
  }
  return chips;
}
