/**
 * @module
 *
 * What the overlay draws for the selection: flashes, the outline, the handles, the rotate handle, locks and reactions.
 */
import { centerOf } from "@notorious/common";
import { turnPoint, turns } from "@notorious/model/blocks";
import type { Camera, Rect } from "../camera.ts";
import { type HandlePoint } from "../selectionGeometry.ts";
import type { OverlayTokens } from "../sceneTheme.ts";
import { drawReactionPills } from "../reactionPills.ts";
import { BADGE_GLYPH } from "../overlayBadges.ts";
import { paintOverlayGlyph } from "../overlayGlyphs.ts";
import { strokeLines } from "../overlayLines.ts";
import { ringLine, traceSelectionLine } from "../selectionLine.ts";
import { chipRaise, drawNamePill, NAME_PILL, namePillWidth } from "../namePills.ts";
import {
  FLASH_RING,
  type FlashRing,
  type OverlayFrame,
  type OverlayStyle,
  type ToScreen,
} from "./overlayTypes.ts";
import {
  clampAlpha,
  cssColor,
  handleRadius,
  marksOf,
  shortName,
  translucentColor,
} from "./overlayShapes.ts";
import { handleCenter } from "./sceneOverlay.ts";

/**
 * Rings each block a link went to in the selection color, fading as its strength falls.
 */
export function drawFlashes(
  context: CanvasRenderingContext2D,
  flashes: readonly FlashRing[],
  style: OverlayStyle,
  screen: ToScreen,
): void {
  context.lineWidth = FLASH_RING.width;
  for (const flash of flashes) {
    const strength = Number.isFinite(flash.strength) ? Math.min(1, Math.max(0, flash.strength)) : 0;
    if (strength === 0) continue;
    const rect = screen(flash.rect);
    const out = FLASH_RING.gap + FLASH_RING.width / 2;
    context.strokeStyle = cssColor(style.selection, strength);
    context.strokeRect(rect.x - out, rect.y - out, rect.w + out * 2, rect.h + out * 2);
  }
}

/**
 * Each selected block's edge, the selection box and its handles (4.13): one pixel lines in the
 * selection blue, and circles of `handle-size` in `selection-handle`, edged in `handle-stroke`
 * over the `handle-shadow` drop. The handle under the pointer grows to `handle-size-hover` with
 * its edge in the selection blue, and the one a resize holds is filled `selection-soft`. While
 * the selection appears every part fades in on the context's alpha (#1724).
 */
export function drawSelection(
  context: CanvasRenderingContext2D,
  frame: OverlayFrame,
  style: OverlayStyle,
): void {
  const camera = frame.camera;
  const width = style.lineWidth === 2 ? 2 : 1;
  const marks = marksOf(style);
  // No inner line (ADR-0418): only More contrast's 2 px lines keep the halo inside them. A
  // locked selection is drawn in the muted color, as the reference whiteboard's gray outline.
  const paint = {
    width,
    line: cssColor(frame.locked === true ? style.lockInk : style.selection),
    halo: width === 2 ? cssColor(style.halo) : null,
    inset: marks.selectionOffsetInset,
    outset: marks.selectionOffsetOutset,
  };
  context.globalAlpha = clampAlpha(frame.selectionAlpha);
  // A block selected alone and turned is outlined and handled turned about its middle (#97).
  const turnedAbout = frame.box ?? frame.outlines[0];
  const edges = () => {
    strokeLines(context, camera, frame.outlines, paint);
    const box = frame.box;
    if (box !== null) {
      strokeLines(context, camera, [{ ...box, outset: frame.boxOutset === true }], paint);
    }
  };
  if (turnedAbout === undefined) edges();
  else turned(context, camera, turnedAbout, frame.turn, edges);
  drawRotateHandle(context, frame.rotateHandle, camera, style);
  const handles = turnedAbout === undefined || frame.turn === undefined
    ? frame.handles
    : frame.handles.map((handle) => ({
      ...handle,
      ...turnPoint(handle, centerOf(turnedAbout), frame.turn ?? 0),
    }));
  drawHandles(context, handles, frame, style);
  context.globalAlpha = 1;
}

/**
 * The handles: every one at rest in one path, filled once under its drop and edged once, then the
 * one that grows on its own over them.
 */
function drawHandles(
  context: CanvasRenderingContext2D,
  handles: readonly HandlePoint[],
  frame: OverlayFrame,
  style: OverlayStyle,
): void {
  if (handles.length === 0) return;
  const marks = marksOf(style);
  const grown = frame.handle ?? null;
  const radius = handleRadius(marks.handleSize);
  context.lineWidth = 1;
  context.beginPath();
  let lifted: HandlePoint | undefined;
  for (const handle of handles) {
    if (grown !== null && handle.handle === grown.name) {
      lifted = handle;
      continue;
    }
    const center = handleCenter(frame.camera, handle);
    if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) continue;
    context.moveTo(center.x + radius, center.y);
    context.arc(center.x, center.y, radius, 0, Math.PI * 2);
  }
  fillWithDrop(context, cssColor(style.handleFill), marks);
  context.strokeStyle = cssColor(marks.handleStroke);
  context.stroke();
  if (lifted === undefined || grown === null) return;
  // The grown handle: its size eased between the two tokens, its edge in the selection blue.
  const center = handleCenter(frame.camera, lifted);
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) return;
  const growth = clampAlpha(grown.growth);
  const size = marks.handleSize + (marks.handleSizeHover - marks.handleSize) * growth;
  context.beginPath();
  context.arc(center.x, center.y, handleRadius(size), 0, Math.PI * 2);
  fillWithDrop(context, cssColor(style.handleFill), marks);
  context.strokeStyle = cssColor(style.selection);
  context.stroke();
}

/**
 * Fills the current path in `fill` over the handle's drop, then clears the drop so the edge drawn
 * next has none.
 */
function fillWithDrop(context: CanvasRenderingContext2D, fill: string, marks: OverlayTokens): void {
  context.shadowColor = translucentColor(marks.handleShadow);
  context.shadowBlur = 2;
  context.shadowOffsetY = 1;
  context.fillStyle = fill;
  context.fill();
  // With no blur and no offset the drop draws nothing, so the edge stroked next has none.
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
}

/**
 * Runs `draw` with the context turned `degrees` about the middle of `rect` on screen, or as it is
 * when `degrees` turns nothing (ADR-0104).
 */
export function turned(
  context: CanvasRenderingContext2D,
  camera: Camera,
  rect: Rect,
  degrees: number | undefined,
  draw: () => void,
): void {
  if (!turns(degrees)) {
    draw();
    return;
  }
  const middle = centerOf(rect);
  const x = (middle.x - camera.x) * camera.zoom;
  const y = (middle.y - camera.y) * camera.zoom;
  context.save();
  context.translate(x, y);
  context.rotate((degrees * Math.PI) / 180);
  context.translate(-x, -y);
  draw();
  context.restore();
}

/**
 * The rotate arrow's size, in pixels: the badges' glyph, `icon-xs`.
 */
const ROTATE_GLYPH = BADGE_GLYPH;

/**
 * The rotate handle (#97, ADR-0418): a `rotate-handle-size` disc in `selection-handle` over the
 * handle's drop, edged 1 px in `handle-stroke`, holding a curved arrow in the card's ink, the same
 * size at every zoom.
 */
function drawRotateHandle(
  context: CanvasRenderingContext2D,
  at: { readonly x: number; readonly y: number } | undefined,
  camera: Camera,
  style: OverlayStyle,
): void {
  if (at === undefined) return;
  const x = (at.x - camera.x) * camera.zoom;
  const y = (at.y - camera.y) * camera.zoom;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const marks = marksOf(style);
  context.beginPath();
  context.arc(x, y, handleRadius(marks.rotateHandleSize), 0, Math.PI * 2);
  fillWithDrop(context, cssColor(style.handleFill), marks);
  context.lineWidth = 1;
  context.strokeStyle = cssColor(marks.handleStroke);
  context.stroke();
  // The icon set's clockwise arrow at icon-xs, whatever the disc's token: a disc of icon-lg
  // holds it with room (ADR-0473).
  paintOverlayGlyph(context, "arrow-clockwise", {
    x,
    y,
    size: ROTATE_GLYPH,
    color: cssColor(style.ink ?? style.lockInk),
  });
}

/**
 * Holds by others (#1809): a 2 px outline `peer-ring-gap` outside the block in the holder's
 * color, following its corners, and their name on the same chip a selection's carries at its top
 * start corner. An agent's is `assistant` with the agent mark, and breathes at `breath` while it
 * works.
 */
export function drawLocks(
  context: CanvasRenderingContext2D,
  frame: OverlayFrame,
  style: OverlayStyle,
): void {
  const marks = marksOf(style);
  for (const lock of frame.locks) {
    const agent = lock.agent === true;
    const line = ringLine(frame.camera, lock.rect, lock.radius ?? 0, {
      gap: marks.peerRingGap,
      width: 2,
    });
    if (line === null) continue;
    context.globalAlpha = agent ? clampAlpha(frame.breath) : 1;
    context.lineWidth = 2;
    context.strokeStyle = cssColor(lock.color);
    context.beginPath();
    traceSelectionLine(context, line);
    context.stroke();
    context.globalAlpha = 1;
    // Cut by characters, not code units, so a name never ends in half an emoji.
    const label = shortName(lock.name);
    const width = namePillWidth(label, style.font, agent);
    const x = Math.round(line.x - 1);
    const y = Math.round(line.y - 1 - NAME_PILL.height - 2 - chipRaise(lock.chipRaise));
    drawNamePill(context, { x, y, width }, { label, color: lock.color, agent }, style.font);
  }
}

/**
 * The reaction pills under blocks (ADR-0184): a disc in the card's color with a guide-colored edge,
 * the viewer's own in the selection color, and the tooltip over the pill the pointer rests on.
 */
export function drawReactions(
  context: CanvasRenderingContext2D,
  frame: OverlayFrame,
  style: OverlayStyle,
): void {
  drawReactionPills(
    context,
    frame.reactionRows ?? [],
    {
      fill: cssColor(style.lockFill),
      edge: cssColor(style.guide),
      ink: cssColor(style.lockInk),
      mineFill: cssColor(style.lockFill),
      mineEdge: cssColor(style.selection),
      mineInk: cssColor(style.selection),
      tipFill: cssColor(style.lockInk),
      tipInk: cssColor(style.lockFill),
      font: style.font,
    },
    frame.camera,
    frame.reactionSelf ?? null,
    frame.reactionHover ?? null,
  );
}
