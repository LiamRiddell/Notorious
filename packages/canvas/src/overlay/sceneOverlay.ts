/**
 * @module
 *
 * The scene overlay: the layer over the board that draws regions, hover, measures, copies, ghosts and guides.
 */
import { type MeasureLine, turns } from "@notorious/model/blocks";
import type { Camera, Rect } from "../camera.ts";
import { SIZE_PILL_HEIGHT, sizePillPlace, type SizeReadout } from "../sizeReadout.ts";
import { drawDraft } from "../draftPreview.ts";
import { drawConnectorMarks, drawSnapPoints } from "../overlayConnectors.ts";
import { type HandlePoint } from "../selectionGeometry.ts";
import type { SnapGuide } from "../snapping.ts";
import { drawMarks } from "../overlayMarks.ts";
import { drawPeerSelections } from "../peerSelections.ts";
import { drawDots, drawGhostMark, drawPlusCircles } from "../quickCreateMarks.ts";
import { drawChipFocus, drawCrossed, drawEntered, drawHalo, drawLasso } from "../overlayRegions.ts";
import {
  drawFound,
  HOVER_DASH,
  hoverPaint,
  keptColor,
  NO_DASH,
  strokeHover,
} from "../overlayRings.ts";
import { drawSpacing } from "../overlaySpacing.ts";
import type {
  OverlayFrame,
  OverlayGhost,
  OverlayHost,
  OverlayLabel,
  OverlayStyle,
  ToScreen,
} from "./overlayTypes.ts";
import {
  cardInk,
  clampAlpha,
  cssColor,
  dotLook,
  emptyFrame,
  hasConnectorMarks,
  marksOf,
  MAX_OUTLINES,
  plusLook,
  regionColors,
  shortName,
  translucentColor,
} from "./overlayShapes.ts";
import {
  drawFlashes,
  drawLocks,
  drawReactions,
  drawSelection,
  turned,
} from "./overlaySelection.ts";

/**
 * The overlay canvas over one board.
 */
export class SceneOverlay {
  readonly canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D | null;
  #wasEmpty = true;
  #paints = 0;

  /**
   * Adds the overlay canvas to `host`, over everything but the chrome.
   */
  constructor(host: OverlayHost) {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    // Stories find the overlay by it, apart from the connectors' canvas under it.
    canvas.setAttribute("data-layer", "overlay");
    Object.assign(canvas.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      pointerEvents: "none",
      zIndex: "var(--z-local-raise)",
    });
    host.appendChild(canvas);
    this.canvas = canvas;
    this.#context = canvas.getContext("2d");
  }

  /**
   * How many times the canvas was cleared and painted again (#1312): a frame with nothing in it
   * after another such frame, which costs nothing, is not counted.
   */
  get paints(): number {
    return this.#paints;
  }

  /**
   * Draws one frame on a board of `width` by `height` CSS pixels at `resolution` device pixels
   * each. A frame with nothing in it after another such frame costs nothing.
   */
  draw(
    frame: OverlayFrame,
    style: OverlayStyle,
    size: { readonly width: number; readonly height: number; readonly resolution: number },
  ): void {
    const context = this.#context;
    if (context === null) return;
    const empty = emptyFrame(frame);
    const resized = this.#fit(size);
    if (empty && this.#wasEmpty && !resized) return;
    this.#wasEmpty = empty;
    this.#paints++;
    // Clear every device pixel, then draw in CSS pixels.
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    context.setTransform(size.resolution, 0, 0, size.resolution, 0, 0);
    if (empty) return;
    const screen = toScreen(frame.camera);
    drawRegions(context, frame, style, screen);
    drawLasso(context, frame.lasso ?? [], frame.camera, regionColors(style, "selectionFill"));
    drawCopies(context, frame.copies ?? [], style, screen);
    drawGhost(context, frame.ghost ?? null, style, screen);
    // Guides fade in and pulse when a block snaps (#1724).
    context.globalAlpha = clampAlpha(frame.guideAlpha);
    drawGuides(context, frame.guides, style, frame.camera);
    drawSpacing(context, frame.spacing ?? [], style, frame.camera, frame.sizes ?? []);
    context.globalAlpha = 1;
    const marks = frame.connectors ?? null;
    if (hasConnectorMarks(marks)) {
      drawConnectorMarks(context, marks, frame.camera, {
        line: cssColor(style.selection),
        handle: cssColor(style.handleFill),
      });
    }
    const peers = frame.peerSelections ?? [];
    drawPeerSelections(context, peers, style.font, frame.camera, size, frame.breath);
    drawSelection(context, frame, style);
    drawFound(context, frame, marksOf(style), style.find ?? style.selection, style.halo);
    drawFlashes(context, frame.flashes ?? [], style, screen);
    drawDots(context, frame.dots ?? [], frame.grownDot ?? null, frame.camera, dotLook(style));
    drawPlusCircles(context, frame.mapPluses ?? [], frame.camera, plusLook(style));
    drawSnapPoints(context, frame.snapPoints ?? [], frame.camera, {
      line: cssColor(style.selection),
      handle: cssColor(style.handleFill),
    });
    drawLocks(context, frame, style);
    drawChipFocus(context, frame.chipFocus, cssColor(style.halo), cssColor(style.selection));
    drawMarks(context, frame, style, cssColor);
    drawReactions(context, frame, style);
    drawLabel(context, frame.label ?? null, style, frame.camera);
    drawSizePill(context, frame.size ?? null, style, frame.camera, size);
    drawMeasures(context, frame.measures ?? [], style, frame.camera);
  }

  /**
   * Sizes the canvas to the board; true when it changed, which clears it.
   */
  #fit(size: { readonly width: number; readonly height: number; readonly resolution: number }) {
    const pixels = (length: number) => {
      const value = Math.round(length * size.resolution);
      return Number.isFinite(value) && value >= 1 ? Math.min(value, 16_384) : 1;
    };
    const width = pixels(size.width);
    const height = pixels(size.height);
    if (this.canvas.width === width && this.canvas.height === height) return false;
    this.canvas.width = width;
    this.canvas.height = height;
    this.#wasEmpty = false;
    return true;
  }

  destroy(): void {
    this.canvas.remove();
  }
}

/**
 * The step from board rectangles to screen pixels at `camera`, on half pixels.
 */
export function toScreen(camera: Camera): ToScreen {
  return (rect) => {
    const x = Math.round((rect.x - camera.x) * camera.zoom) + 0.5;
    const y = Math.round((rect.y - camera.y) * camera.zoom) + 0.5;
    const w = Math.round(rect.w * camera.zoom);
    const h = Math.round(rect.h * camera.zoom);
    return { x, y, w, h };
  };
}

/**
 * Where a handle's center goes on screen: on the middle of the one pixel edge line it sits on,
 * so the line runs through the circle's center at every zoom.
 */
export function handleCenter(
  camera: Camera,
  handle: HandlePoint,
): { readonly x: number; readonly y: number } {
  const across = (position: number, origin: number, start: boolean, end: boolean) => {
    const at = Math.round((position - origin) * camera.zoom);
    return start ? at + 0.5 : end ? at - 0.5 : at;
  };
  const name = handle.handle;
  return {
    x: across(handle.x, camera.x, name.endsWith("w"), name.endsWith("e")),
    y: across(handle.y, camera.y, name.startsWith("n"), name.startsWith("s")),
  };
}

/**
 * A board point on the screen.
 */
function toScreenPoint(
  point: { readonly x: number; readonly y: number },
  camera: Camera,
): { x: number; y: number } {
  return { x: (point.x - camera.x) * camera.zoom, y: (point.y - camera.y) * camera.zoom };
}

/**
 * The hover outline, the frame a card will join, and the marquee.
 */
function drawRegions(
  context: CanvasRenderingContext2D,
  frame: OverlayFrame,
  style: OverlayStyle,
  screen: ToScreen,
): void {
  // The frame a dragged card will join (#110): a light tint and a 2 pixel outline in the
  // selection blue.
  if (frame.dropTarget !== null) {
    const rect = screen(frame.dropTarget);
    context.fillStyle = translucentColor(marksOf(style).selectionFill);
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
    context.lineWidth = 2;
    context.strokeStyle = cssColor(style.selection);
    context.strokeRect(rect.x, rect.y, rect.w, rect.h);
  }
  drawCrossed(context, frame.crossed, screen, regionColors(style, "selectionFillStrong"));
  const marks = marksOf(style);
  drawHalo(context, frame.halo, screen, {
    color: translucentColor(marks.assistantSoft),
    line: cssColor(style.assistant ?? style.selection),
    width: marks.selectionHaloWidth,
  });
  drawEntered(context, frame.entered ?? null, screen, cssColor(style.selection));
  drawHover(context, frame, style);
  // The marquee, a translucent rectangle.
  if (frame.marquee !== null) {
    const rect = screen(frame.marquee);
    context.fillStyle = translucentColor(marksOf(style).selectionFill);
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
    context.lineWidth = 1;
    context.strokeStyle = cssColor(style.selection);
    // A long press's precise marquee is dashed, 4 pixels on and 4 off (#162).
    if (frame.preciseMarquee === true) context.setLineDash([4, 4]);
    context.strokeRect(rect.x, rect.y, rect.w, rect.h);
    context.setLineDash([]);
  }
  // The box an add tool is drawing: the real block, see-through, or a dashed outline.
  const fill = frame.draftFill === undefined
    ? null
    : cssColor(frame.draftFill, marksOf(style).dimmed);
  const draft = frame.draft ?? null;
  const look = { paint: frame.paintDraft ?? null, fill, line: cssColor(style.selection) };
  if (draft !== null) drawDraft(context, screen(draft), frame.camera.zoom, look);
}

/**
 * The block under the pointer (#99): a full line on its edge, wider on a frame, following its
 * corners, with the canvas colored halo inside it, fading in and out on the context's alpha.
 */
function drawHover(
  context: CanvasRenderingContext2D,
  frame: OverlayFrame,
  style: OverlayStyle,
): void {
  const hover = frame.hover;
  if (hover === null) return;
  const width = Number.isFinite(hover.width) ? Math.min(4, Math.max(1, hover.width)) : 1;
  // The line fades in and out on the context's alpha, never a new color (#1724); it keeps its
  // halo, so it reads on a fill of its own blue (ADR-0418).
  context.globalAlpha = clampAlpha(hover.alpha);
  if (hover.dashed === true) context.setLineDash(HOVER_DASH);
  const paint = hoverPaint(
    width,
    keptColor(hover.color),
    keptColor(style.halo),
    marksOf(style).selectionOffsetOutset,
  );
  if (turns(hover.turn)) {
    turned(context, frame.camera, hover.rect, hover.turn, () => {
      strokeHover(context, frame.camera, hover, paint);
    });
  } else strokeHover(context, frame.camera, hover, paint);
  if (hover.dashed === true) context.setLineDash(NO_DASH);
  context.globalAlpha = 1;
}

/**
 * The height of a label's pill on screen, in pixels: `chip-sm` (4.13).
 */
const LABEL_HEIGHT = 24;

/**
 * A label in a pill of the selection blue, white text, its top left corner at its board point.
 */
function drawLabel(
  context: CanvasRenderingContext2D,
  label: OverlayLabel | null,
  style: OverlayStyle,
  camera: Camera,
): void {
  if (label === null) return;
  const x = Math.round((label.at.x - camera.x) * camera.zoom);
  const y = Math.round((label.at.y - camera.y) * camera.zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const words = shortName(label.text);
  // `text-caption` at 500, as the size label is set (4.13).
  context.font = `500 13px ${style.font}`;
  context.textBaseline = "middle";
  const width = Math.ceil(context.measureText(words).width) + 12;
  context.fillStyle = cssColor(style.selection);
  context.beginPath();
  context.roundRect(x, y, width, LABEL_HEIGHT, LABEL_HEIGHT / 2);
  context.fill();
  context.fillStyle = cssColor(marksOf(style).selectionForeground);
  context.fillText(words, x + 6, y + LABEL_HEIGHT / 2);
}

/**
 * Alt's measurements (#164): each distance a 1 pixel line in the guide color with a short bar at
 * each end, and its length in whole board units in a pill of the guide color at its middle, the
 * same size at every zoom. A line under 4 pixels on screen draws its pill alone.
 */
export function drawMeasures(
  context: CanvasRenderingContext2D,
  lines: readonly MeasureLine[],
  style: OverlayStyle,
  camera: Camera,
): void {
  if (lines.length === 0) return;
  const color = cssColor(style.guide);
  context.strokeStyle = color;
  context.lineWidth = 1;
  context.font = `600 11px ${style.font}`;
  context.textBaseline = "middle";
  for (const line of lines) {
    const from = toScreenPoint(line.from, camera);
    const to = toScreenPoint(line.to, camera);
    if (![from.x, from.y, to.x, to.y].every(Number.isFinite)) continue;
    // The line and its end bars, on the half pixel so a 1 pixel line stays sharp.
    const across = line.axis === "x";
    context.beginPath();
    context.moveTo(Math.round(from.x) + 0.5, Math.round(from.y) + 0.5);
    context.lineTo(Math.round(to.x) + 0.5, Math.round(to.y) + 0.5);
    for (const end of [from, to]) {
      const x = Math.round(end.x) + 0.5;
      const y = Math.round(end.y) + 0.5;
      if (across) {
        context.moveTo(x, y - 4);
        context.lineTo(x, y + 4);
      } else {
        context.moveTo(x - 4, y);
        context.lineTo(x + 4, y);
      }
    }
    context.stroke();
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    drawMeasurePill(context, String(line.value), middle, { fill: color, ink: cardInk(style) });
  }
}

/**
 * A measurement's length in a pill centered on a screen point.
 */
function drawMeasurePill(
  context: CanvasRenderingContext2D,
  text: string,
  { x, y }: { readonly x: number; readonly y: number },
  colors: { readonly fill: string; readonly ink: string },
): void {
  const width = Math.ceil(context.measureText(text).width) + 10;
  const height = 16;
  const left = Math.round(x - width / 2);
  const top = Math.round(y - height / 2);
  context.fillStyle = colors.fill;
  context.beginPath();
  context.roundRect(left, top, width, height, height / 2);
  context.fill();
  context.fillStyle = colors.ink;
  context.fillText(text, left + 5, top + height / 2);
}

/**
 * The widths of the texts the size pill has drawn, by text, so a resize measures each reading
 * once; cleared when it grows past a few hundred.
 */
const PILL_WIDTHS = new Map<string, number>();

/**
 * The size readout (#72): a pill of the selection blue with white text under the box being
 * resized, held on screen and clear of the dragged handle (`sizePillPlace`).
 */
function drawSizePill(
  context: CanvasRenderingContext2D,
  readout: SizeReadout | null,
  style: OverlayStyle,
  camera: Camera,
  screen: { readonly width: number; readonly height: number },
): void {
  if (readout === null) return;
  // The text's width is measured once per text and font, then the pill placed on screen, set in
  // `text-caption` at 500 (4.13).
  context.font = `500 13px ${style.font}`;
  const key = `${style.font}\n${readout.text}`;
  let width = PILL_WIDTHS.get(key);
  if (width === undefined) {
    if (PILL_WIDTHS.size > 256) PILL_WIDTHS.clear();
    width = Math.ceil(context.measureText(readout.text).width) + 16;
    PILL_WIDTHS.set(key, width);
  }
  const box = toScreen(camera)(readout.box);
  const handle = {
    x: (readout.handle.x - camera.x) * camera.zoom,
    y: (readout.handle.y - camera.y) * camera.zoom,
  };
  const at = sizePillPlace(box, handle, width, screen);
  if (at === null) return;
  context.fillStyle = cssColor(style.selection);
  context.beginPath();
  context.roundRect(at.x, at.y, width, SIZE_PILL_HEIGHT, SIZE_PILL_HEIGHT / 2);
  context.fill();
  context.fillStyle = cssColor(marksOf(style).selectionForeground);
  context.textBaseline = "middle";
  context.textAlign = "center";
  context.fillText(readout.text, at.x + width / 2, at.y + SIZE_PILL_HEIGHT / 2);
  context.textAlign = "left";
}

/**
 * The copies an Alt drag would drop: each a light fill of the selection blue with a line on its
 * edge, so the originals left where they are and the copies following the pointer read apart. At
 * most MAX_OUTLINES are drawn; a larger drag shows the first of them.
 */
function drawCopies(
  context: CanvasRenderingContext2D,
  copies: readonly Rect[],
  style: OverlayStyle,
  screen: ToScreen,
): void {
  if (copies.length === 0) return;
  context.lineWidth = 1;
  context.fillStyle = translucentColor(marksOf(style).selectionFillStrong);
  context.strokeStyle = cssColor(style.selection);
  for (const copy of copies.slice(0, MAX_OUTLINES)) {
    const rect = screen(copy);
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
    context.strokeRect(rect.x, rect.y, rect.w, rect.h);
  }
}

/**
 * A quick create's preview (#79, 4.14): the copy's box filled `selection-fill` and edged in the
 * selection blue at `opacity-dimmed`, and the line to it dashed in the connector color.
 */
function drawGhost(
  context: CanvasRenderingContext2D,
  ghost: OverlayGhost | null,
  style: OverlayStyle,
  screen: ToScreen,
): void {
  if (ghost === null) return;
  const marks = marksOf(style);
  const [from, to] = (ghost.line ?? []).map((point) => screen({ ...point, w: 0, h: 0 }));
  drawGhostMark(
    context,
    screen(ghost.rect),
    from && to ? [from, to] : null,
    clampAlpha(ghost.alpha),
    {
      fill: translucentColor(marks.selectionFill),
      edge: cssColor(style.selection, marks.dimmed),
      line: cssColor(style.connector ?? style.selection, marks.dimmed),
    },
  );
}

/**
 * The alignment guides, one pixel wide, with a small cross at each end.
 */
function drawGuides(
  context: CanvasRenderingContext2D,
  guides: readonly SnapGuide[],
  style: OverlayStyle,
  camera: Camera,
): void {
  if (guides.length === 0) return;
  context.lineWidth = 1;
  context.strokeStyle = cssColor(style.guide);
  context.beginPath();
  for (const guide of guides) {
    const at = Math.round(
      (guide.axis === "x" ? guide.position - camera.x : guide.position - camera.y) *
        camera.zoom,
    ) + 0.5;
    const offset = guide.axis === "x" ? camera.y : camera.x;
    const from = (guide.from - offset) * camera.zoom;
    const to = (guide.to - offset) * camera.zoom;
    if (guide.axis === "x") {
      context.moveTo(at, from);
      context.lineTo(at, to);
    } else {
      context.moveTo(from, at);
      context.lineTo(to, at);
    }
  }
  context.stroke();
}
