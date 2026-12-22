/**
 * @module
 * The marks the overlay draws on blocks, in the order they stack (#136, #226, #550, #1898): the
 * padlock badges, the link badges, the fold counts and the status chips of selected blocks. Each is
 * a pill or a disc of one size on screen at every zoom, in the padlock's colors, the selection's
 * or the warning's (`warning-soft` with `warning` for a chip). The overlay (`overlay.ts`) hands
 * its frame, its style and its way of writing a color here.
 */
import type { Camera, Rect } from "./camera.ts";
import { drawFoldBadges, type FoldBadge } from "./foldBadges.ts";
import { drawLinkBadges, drawLockBadges } from "./overlayBadges.ts";
import { type DifferenceFrame, drawDifference } from "./overlayDifference.ts";
import type { OverlayTokens } from "./sceneTheme.ts";
import { FALLBACK_OVERLAY } from "./sceneThemeFallback.ts";
import { drawStatusChips, type StatusChip } from "./statusChips.ts";

/**
 * The marks a frame holds, each none when absent.
 */
export interface MarkedFrame extends DifferenceFrame {
  readonly camera: Camera;
  readonly badges?: readonly Rect[];
  readonly linkBadges?: readonly Rect[];
  readonly foldBadges?: readonly FoldBadge[];
  readonly statusChips?: readonly StatusChip[];
}

/**
 * The colors the marks are drawn in, as the overlay's style names them.
 */
export interface MarkStyle {
  readonly lockFill: number;
  readonly lockInk: number;
  readonly selection: number;
  readonly font: string;
  readonly mono?: string;
  readonly marks?: OverlayTokens;
}

/**
 * Draws the frame's padlock and link badges, fold counts and status chips, and the difference a
 * Code Mode preview would make (#3560), `css` writing a 0xRRGGBB color as CSS.
 */
export function drawMarks(
  context: CanvasRenderingContext2D,
  frame: MarkedFrame,
  style: MarkStyle,
  css: (color: number, alpha?: number) => string,
): void {
  const badgeColors = {
    fill: css(style.lockFill),
    ink: css(style.lockInk),
    edge: css(style.selection),
  };
  drawLockBadges(context, frame.badges ?? [], badgeColors, frame.camera);
  drawLinkBadges(context, frame.linkBadges ?? [], badgeColors, frame.camera);
  drawFoldBadges(context, frame.foldBadges ?? [], {
    fill: css(style.lockFill),
    edge: css(style.selection),
    ink: css(style.selection),
    font: style.font,
  }, frame.camera);
  const marks = style.marks ?? FALLBACK_OVERLAY;
  drawStatusChips(context, frame.statusChips ?? [], {
    fill: css(marks.warningSoft),
    ink: css(marks.warning),
    font: style.mono ?? style.font,
  }, frame.camera);
  drawDifference(context, frame.difference, frame.camera, marks, css);
}
