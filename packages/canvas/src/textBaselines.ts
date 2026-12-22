/**
 * @module
 * Where a text block's baselines are (#1877, ADR-0468): how far below the block's top its first and
 * last lines' baselines sit, from the type size, the inset and the ascent the renderer puts the
 * baseline at, so a moving text block's first baseline can snap to a neighbor's (baselineSnapping.ts).
 * The lines counted are the lines drawn: one for a block with no line break and an automatic width,
 * otherwise the layout's, which wraps a fixed width, so a wrapped block's last baseline is the one
 * its last drawn line sits on.
 */
import {
  resolveStyle,
  TEXT,
  TEXT_INSET,
  TEXT_LEADING,
  turnedBounds,
} from "@notorious/model/blocks";
import {
  type Baseline,
  baselineHeight,
  BaselineTargets,
  firstBaselineOffset,
} from "./baselineSnapping.ts";
import type { Rect } from "./camera.ts";
import { TEXT_DRAWING } from "./blocks/text.ts";
import { styleFor } from "./blocks/drawing.ts";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import { freeLinePlacement } from "./blockSprite/lineLayout.ts";
import { pixiInkAscent } from "./lineBox.ts";
import { SnapTargets } from "./snapping.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * The share of the type size a baseline sits below its line's top when no canvas can measure the
 * face (a test, a worker): the common ascent of a sans face.
 */
export const FALLBACK_ASCENT = 0.8;

/**
 * How far below the block's top the first and the last baselines of text block `block` sit, or
 * null for a block that is no text block or whose type size is not a usable number.
 */
export function textBaselineOffsets(
  block: SceneBlock,
  theme: SceneTheme,
): { readonly first: number; readonly last: number } | null {
  if (block.kind !== TEXT_DRAWING.kind || block.collapsed) return null;
  const body = TEXT_DRAWING.textLook(block, theme).body;
  if (body === null || !(Number.isFinite(body.fontSize) && body.fontSize > 0)) return null;
  const ascent = pixiInkAscent(body.fontFamily, body.fontSize) ?? body.fontSize * FALLBACK_ASCENT;
  const lineHeight = body.fontSize * TEXT_LEADING;
  const first = firstBaselineOffset({ insetY: TEXT_INSET.y, lineHeight, ascent });
  if (first === null) return null;
  const widthMode = resolveStyle(TEXT, styleFor(TEXT, block.style)).widthMode ?? "auto";
  // A block with no line break and an automatic width is one line, and costs no layout.
  const single = widthMode === "auto" && !block.text.includes("\n");
  const lines = single ? 1 : freeLinePlacement(block, body, widthMode).lines.count;
  return { first, last: first + Math.max(0, lines - 1) * lineHeight };
}

/**
 * The baselines on the board of text block `block` drawn in `rect` and turned `degrees`: its first
 * and, when it has more lines, its last, each across the upright box around the block.
 */
export function textBaselines(
  block: SceneBlock,
  rect: Rect,
  degrees: number,
  theme: SceneTheme,
  across: { readonly from: number; readonly to: number },
): Baseline[] {
  const flat: number[] = [];
  pushTextBaselines(flat, block, rect, degrees, theme, across);
  const lines: Baseline[] = [];
  for (let at = 0; at < flat.length; at += 3) {
    lines.push({ y: flat[at] ?? 0, from: across.from, to: across.to });
  }
  return lines;
}

/**
 * Appends the baselines of `textBaselines` to `flat`, each as its height and the stretch across,
 * three numbers a line, so a gesture's start over thousands of blocks makes no object for any.
 */
function pushTextBaselines(
  flat: number[],
  block: SceneBlock,
  rect: Rect,
  degrees: number,
  theme: SceneTheme,
  across: { readonly from: number; readonly to: number },
): void {
  const offsets = textBaselineOffsets(block, theme);
  if (offsets === null) return;
  const first = baselineHeight(rect, degrees, offsets.first);
  if (first !== null) flat.push(first, across.from, across.to);
  if (offsets.last <= offsets.first) return;
  const last = baselineHeight(rect, degrees, offsets.last);
  if (last !== null) flat.push(last, across.from, across.to);
}

/**
 * What the scene gives the snap targets to read: the drawn box of a block, how far it is turned,
 * the block itself and the theme, all as they are at the gesture's start.
 */
export interface SnapSource {
  rect(id: string): Rect | undefined;
  rotation(id: string): number | undefined;
  block(id: string): SceneBlock | undefined;
  readonly theme: SceneTheme;
}

/**
 * The lines of the blocks `ids` that a gesture snaps to, leaving out `excluding`: each block's
 * box (a turned block's by the upright box around it, ADR-0104) and, for a text block, its
 * baselines (#1877).
 */
export function snapTargetsOf(
  ids: Iterable<string>,
  excluding: ReadonlySet<string>,
  source: SnapSource,
): SnapTargets {
  const rects: Rect[] = [];
  const baselines: number[] = [];
  for (const id of ids) {
    const rect = excluding.has(id) ? undefined : source.rect(id);
    if (rect === undefined) continue;
    const upright = turnedBounds(rect, source.rotation(id));
    rects.push(upright);
    const block = source.block(id);
    if (block === undefined) continue;
    pushTextBaselines(baselines, block, rect, source.rotation(id) ?? 0, source.theme, {
      from: upright.x,
      to: upright.x + upright.w,
    });
  }
  return new SnapTargets(rects, BaselineTargets.fromFlat(baselines));
}

/**
 * The board height of text block `id`'s first baseline as it is drawn, turn included, or
 * undefined for a block that is no text block (#1877).
 */
export function firstBaselineHeight(id: string, source: SnapSource): number | undefined {
  const block = source.block(id);
  const rect = source.rect(id);
  const offset = block === undefined ? undefined : textBaselineOffsets(block, source.theme)?.first;
  if (offset === undefined || rect === undefined) return undefined;
  return baselineHeight(rect, source.rotation(id) ?? 0, offset) ?? undefined;
}

/**
 * How far below its top text block `id`'s first baseline sits, or undefined for a block that is
 * no text block or is turned, whose top edge no longer says where its baseline is (#1877).
 */
export function firstBaselineDrop(id: string, source: SnapSource): number | undefined {
  if ((source.rotation(id) ?? 0) % 360 !== 0) return undefined;
  const block = source.block(id);
  return block === undefined ? undefined : textBaselineOffsets(block, source.theme)?.first;
}

/**
 * The input host's two baseline questions, answered from the scene's snap source (#1877).
 */
export function baselineHost(source: () => SnapSource): {
  readonly baselineOf: (id: string) => number | undefined;
  readonly baselineOffsetOf: (id: string) => number | undefined;
} {
  return {
    baselineOf: (id) => firstBaselineHeight(id, source()),
    baselineOffsetOf: (id) => firstBaselineDrop(id, source()),
  };
}
