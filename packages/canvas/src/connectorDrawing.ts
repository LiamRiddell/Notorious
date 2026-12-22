/**
 * @module
 * How the scene draws its connectors (#41, ADR-0083): one set of paths, from `connectorPath`,
 * traced the same way into the Pixi layer over the GPU cards below the card level and into a 2D
 * canvas over the kit's DOM cards from it, so a connector looks the same at every zoom. The
 * connectors are drawn in groups of one look (ADR-0100), a color, an opacity and a width: each
 * group's lines are stroked in one pass and its caps filled in another, so a board of lines drawn
 * alike is still two passes. The DOM level's canvas sits over the cards and under the frame names
 * and the overlay, and draws only the connectors whose paths meet the screen.
 *
 * ```mermaid
 * flowchart LR
 *   PATHS["Connector paths, board units"] --> CARDS{"Kit cards drawn?"}
 *   CARDS -->|"no: below 35%"| PIXI["Pixi lines layer, moved on the GPU"]
 *   CARDS -->|"yes"| LAYER["ConnectorLayer: 2D canvas over the cards, each frame"]
 * ```
 */
import {
  type CapDrawing,
  CONNECTOR_WIDTH,
  type ConnectorPath,
  MIN_SCREEN_WIDTH,
} from "@notorious/model/blocks";
import type { Camera, Rect } from "./camera.ts";

/**
 * What a path is traced into: a Pixi `Graphics`, or a 2D canvas context, through the calls they
 * share.
 */
export interface PathTarget {
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath(): unknown;
}

/**
 * Traces every connector's line into `target`, from inside its start cap to inside its end cap.
 */
export function traceLines(target: PathTarget, paths: Iterable<ConnectorPath>): void {
  for (const path of paths) {
    // A solid line whole; a dashed or dotted one a dash or dot at a time, four numbers each (#96).
    const runs = path.runs;
    if (runs === null) {
      // Through every corner of an elbowed line (#57); a straight line's are its two ends.
      const line = path.line;
      target.moveTo(path.lineStart.x, path.lineStart.y);
      for (let at = 1; at < line.length; at++) {
        const point = line[at];
        if (point !== undefined) target.lineTo(point.x, point.y);
      }
      continue;
    }
    for (let at = 0; at + 3 < runs.length; at += 4) {
      target.moveTo(runs[at] ?? 0, runs[at + 1] ?? 0);
      target.lineTo(runs[at + 2] ?? 0, runs[at + 3] ?? 0);
    }
  }
}

/**
 * The parts a cap is drawn in: outlines filled in the line's color, outlines filled in the
 * board's color and edged in the line's, and open runs stroked in the line's.
 */
export type CapPart = keyof CapDrawing;

/**
 * Traces one part of every connector's caps into `target`: the outlines closed, the runs open.
 */
export function traceCaps(
  target: PathTarget,
  paths: Iterable<ConnectorPath>,
  part: CapPart,
): void {
  for (const path of paths) {
    for (const cap of path.caps) {
      for (const points of cap[part]) {
        const [first, ...rest] = points;
        if (first === undefined) continue;
        target.moveTo(first.x, first.y);
        for (const point of rest) target.lineTo(point.x, point.y);
        if (part !== "strokes") target.closePath();
      }
    }
  }
}

/**
 * Whether any of `paths` has a cap drawn in `part`.
 */
export function hasCapPart(paths: Iterable<ConnectorPath>, part: CapPart): boolean {
  for (const path of paths) if (path.caps.some((cap) => cap[part].length > 0)) return true;
  return false;
}

/**
 * How many steps a doubling of the zoom is cut into when the connectors' width is worked out.
 */
const WIDTH_STEPS = 8;

/**
 * The zoom the connectors' width is worked out at for `zoom`: the zoom itself, cut down to an
 * eighth of a doubling, where the width follows it (`drawnWidth` keeps one pixel on screen), and
 * 1 from where a connector's own width is at least a pixel. So zooming far out draws the lines
 * again a few times a doubling, at most 9% too wide, and zooming close up never does.
 */
export function lineZoom(zoom: number, width = CONNECTOR_WIDTH): number {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom * width >= MIN_SCREEN_WIDTH) return 1;
  return 2 ** (Math.floor(Math.log2(zoom) * WIDTH_STEPS) / WIDTH_STEPS);
}

/**
 * Whether two rectangles share any point.
 */
export function rectsMeet(one: Rect, other: Rect): boolean {
  return one.x <= other.x + other.w && other.x <= one.x + one.w && one.y <= other.y + other.h &&
    other.y <= one.y + one.h;
}

/**
 * The 2D context calls the layer draws with: a page's `CanvasRenderingContext2D`, or a test's
 * stand-in.
 */
export interface LayerContext extends GroupContext {
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
}

/**
 * The 2D context calls one group of lines draws with.
 */
export interface GroupContext extends PathTarget {
  beginPath(): void;
  stroke(): void;
  fill(): void;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  globalAlpha: number;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
}

/**
 * Connectors drawn alike (ADR-0100): their paths, the width they are drawn at in board units,
 * their color as CSS takes it, and their opacity.
 */
export interface LineGroup {
  readonly paths: readonly ConnectorPath[];
  readonly width: number;
  readonly color: string;
  readonly opacity: number;
  /**
   * Whether its runs have round ends: a dotted line's dots (#96).
   */
  readonly round?: boolean;
}

/**
 * Draws one group of lines into `context` in board units: every line in one stroke, then every
 * cap, the open ones filled in `board`, the board's color, before they are edged.
 */
export function drawGroup(context: GroupContext, group: LineGroup, board: string): void {
  const { paths } = group;
  if (paths.length === 0) return;
  // One look for the whole group, its lines first.
  context.globalAlpha = group.opacity;
  context.lineWidth = group.width;
  context.lineCap = group.round === true ? "round" : "butt";
  context.lineJoin = "miter";
  context.strokeStyle = group.color;
  context.fillStyle = group.color;
  context.beginPath();
  traceLines(context, paths);
  context.stroke();
  // Then its caps: the solid ones filled in its color, the open ones filled in the board's and
  // edged, the runs stroked; a part no cap uses is skipped.
  context.lineCap = "butt";
  if (hasCapPart(paths, "solid")) {
    context.beginPath();
    traceCaps(context, paths, "solid");
    context.fill();
  }
  if (hasCapPart(paths, "hollow")) {
    context.beginPath();
    traceCaps(context, paths, "hollow");
    context.fillStyle = board;
    context.fill();
    context.stroke();
  }
  if (hasCapPart(paths, "strokes")) {
    context.beginPath();
    traceCaps(context, paths, "strokes");
    context.stroke();
  }
  context.globalAlpha = 1;
}

/**
 * What a frame of the layer draws: the camera, the groups of lines, and the board's color, which
 * an open cap is filled with.
 */
export interface LayerFrame {
  readonly camera: Camera;
  readonly groups: readonly LineGroup[];
  readonly board: string;
}

/**
 * Whether a frame draws no line.
 */
function emptyFrame(frame: LayerFrame): boolean {
  return frame.groups.every((group) => group.paths.length === 0);
}

/**
 * Draws `frame` into `context`, a canvas of `size` CSS pixels at `resolution` device pixels each:
 * clears it, then draws each group's lines and caps in board units, moved and scaled by the
 * camera.
 */
export function drawLayer(
  context: LayerContext,
  frame: LayerFrame,
  size: { readonly width: number; readonly height: number; readonly resolution: number },
): void {
  const { resolution } = size;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, size.width * resolution, size.height * resolution);
  if (emptyFrame(frame)) return;
  const { x, y, zoom } = frame.camera;
  const scale = zoom * resolution;
  context.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  for (const group of frame.groups) drawGroup(context, group, frame.board);
}

/**
 * Where the layer puts its canvas: a page element that takes a child before another.
 */
export interface ConnectorLayerHost {
  readonly ownerDocument: { createElement(tag: "canvas"): HTMLCanvasElement };
  appendChild(child: HTMLCanvasElement): unknown;
}

/**
 * The 2D canvas the connectors draw on from the card level (ADR-0083): over the kit's DOM cards,
 * and under the frame names and the overlay, which the scene adds after it.
 */
export class ConnectorLayer {
  readonly canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D | null;
  /**
   * Whether the last frame drew any connector, so an empty board clears its canvas once.
   */
  #drawn = true;

  constructor(host: ConnectorLayerHost) {
    const canvas = host.ownerDocument.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    // Stories find the layer by it.
    canvas.setAttribute("data-layer", "connectors");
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
   * Draws `frame` on a board of `size` CSS pixels at `resolution` device pixels each, resizing
   * the canvas first when the board's size changed. A frame with nothing in it after another
   * such frame costs nothing.
   */
  draw(
    frame: LayerFrame,
    size: { readonly width: number; readonly height: number; readonly resolution: number },
  ): void {
    const context = this.#context;
    if (context === null) return;
    const width = Math.max(1, Math.round(size.width * size.resolution));
    const height = Math.max(1, Math.round(size.height * size.resolution));
    const resized = this.canvas.width !== width || this.canvas.height !== height;
    if (resized) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const empty = emptyFrame(frame);
    if (empty && !this.#drawn && !resized) return;
    this.#drawn = !empty;
    drawLayer(context, frame, size);
  }

  /**
   * Takes the canvas off the page.
   */
  destroy(): void {
    this.canvas.remove();
  }
}
