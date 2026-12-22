/**
 * @module
 * The flow along a connector (#514, ADR-0199): a light that runs from one end of the line to the
 * other, the way React Flow animates an edge, drawn for the connectors whose style sets `flow`.
 * The line itself is drawn as any line is, by the Pixi tiles or the canvas over the cards; this
 * layer is a second 2D canvas over it that draws only the moving part, short stretches of the
 * board's color along the middle of the line, so a still line is exactly what an image or a JSON
 * Canvas export shows. A line that does not flow costs nothing: with no flowing connector the
 * canvas is not drawn and no frame is asked for.
 *
 * Three limits keep the animation sensible. At most MAX_FLOWING connectors flow in one frame;
 * the rest on screen stay still, and the scene counts them (`refused`). A reader who asks for
 * reduced motion sees no flow at all. The dash pattern is one scratch array reused for every
 * line and every frame, so a frame allocates nothing of its own.
 *
 * ```mermaid
 * flowchart LR
 *   STYLE["Style: flow forward or backward"] --> PICK["On screen, reduced motion off, first MAX_FLOWING"]
 *   PICK --> DASH["Dash pattern in the line's width, offset by the clock"]
 *   DASH --> CANVAS["FlowLayer canvas over the lines"]
 *   PICK -->|"past the cap"| STILL["Drawn still, counted as refused"]
 * ```
 */
import { DURATION } from "@notorious/ui/motion";
import type { ConnectorPath, LineFlow } from "@notorious/model/blocks";
import type { Camera, Rect } from "./camera.ts";
import { rectsMeet } from "./connectorDrawing.ts";
import type { PathTarget } from "./connectorDrawing.ts";

/**
 * A solid line's dash pattern, reset at the end of a frame without making a new list each time.
 */
const NO_DASH: number[] = [];

/**
 * The most connectors that flow in one frame. A board with more on screen draws the rest still.
 */
export const MAX_FLOWING = 64;

/**
 * How long the pattern takes to run one period along a line, in milliseconds: `duration-flow`.
 */
export const FLOW_PERIOD_MS: number = DURATION["duration-flow"];

/**
 * How long a lit stretch is, in line widths.
 */
export const FLOW_ON = 2;

/**
 * How long the dark stretch after each lit one is, in line widths.
 */
export const FLOW_OFF = 5;

/**
 * How wide the light is, as a share of the line's width.
 */
export const FLOW_THICKNESS = 0.55;

/**
 * The 2D context calls a flowing line draws with: a page's `CanvasRenderingContext2D`, or a
 * test's stand-in.
 */
export interface FlowContext extends PathTarget {
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  stroke(): void;
  setLineDash(segments: number[]): void;
  lineDashOffset: number;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  globalAlpha: number;
  strokeStyle: string | CanvasGradient | CanvasPattern;
}

/**
 * The parts of a connector's style the light reads: how it runs and how opaque the line is.
 */
export interface FlowLook {
  readonly opacity: number;
  readonly flow: LineFlow;
}

/**
 * Whether a connector flows at all: `forward` and `backward` do, `none` does not.
 */
export function flows(flow: string): flow is "forward" | "backward" {
  return flow === "forward" || flow === "backward";
}

/**
 * How far the pattern is shifted along a line at `time` (milliseconds on the page's clock): a
 * canvas dash offset in board units, negative for forward so the light moves towards the end.
 * A time that is not a number, or a width that is not above zero, gives 0, the pattern at rest.
 */
export function flowOffset(time: number, flow: LineFlow, width: number): number {
  if (!Number.isFinite(time) || !(width > 0) || !Number.isFinite(width)) return 0;
  const cycle = (FLOW_ON + FLOW_OFF) * width;
  // A width so large its period overflows has no pattern to shift.
  if (!Number.isFinite(cycle)) return 0;
  const phase = ((time % FLOW_PERIOD_MS) + FLOW_PERIOD_MS) % FLOW_PERIOD_MS / FLOW_PERIOD_MS;
  const shift = phase * cycle;
  return flow === "backward" ? shift : -shift;
}

/**
 * Fills `into` with the dash pattern for a line `width` wide and answers it: one lit stretch,
 * one dark. A width that is not above zero, or so large its period overflows, gives `[0, 1]`, a pattern that draws
 * nothing, rather than one that never ends.
 */
export function flowDash(width: number, into: number[]): number[] {
  const usable = width > 0 && Number.isFinite((FLOW_ON + FLOW_OFF) * width);
  into[0] = usable ? FLOW_ON * width : 0;
  into[1] = usable ? FLOW_OFF * width : 1;
  into.length = 2;
  return into;
}

/**
 * Draws the light along one line in board units: its points traced as the line is, stroked in
 * `color` at a share of `width` with the dash pattern shifted by the clock.
 */
export function drawFlowLine(
  context: FlowContext,
  scratch: number[],
  path: ConnectorPath,
  look: FlowLook,
  width: number,
  color: string,
  time: number,
): void {
  const line = path.line;
  if (line.length < 2 || !flows(look.flow)) return;
  context.setLineDash(flowDash(width, scratch));
  context.lineDashOffset = flowOffset(time, look.flow, width);
  context.lineWidth = width * FLOW_THICKNESS;
  context.globalAlpha = look.opacity;
  context.strokeStyle = color;
  context.beginPath();
  context.moveTo(path.lineStart.x, path.lineStart.y);
  for (let at = 1; at < line.length; at++) {
    const point = line[at];
    if (point !== undefined) context.lineTo(point.x, point.y);
  }
  context.stroke();
}

/**
 * The connectors that flow, by id, and the choice of which of them move in a frame: those that
 * meet the view, in the order they were set, up to a cap; the rest on screen are counted as
 * refused. A roster with none costs a frame one comparison.
 */
export class FlowRoster {
  readonly #ids = new Set<string>();
  /**
   * How many flowed in the last `visit`, and how many on screen were left still for the cap.
   */
  shown = 0;
  refused = 0;

  /**
   * Notes that connector `id` flows (`on`) or does not.
   */
  set(id: string, on: boolean): void {
    if (on) this.#ids.add(id);
    else this.#ids.delete(id);
  }

  /**
   * Forgets every connector.
   */
  clear(): void {
    this.#ids.clear();
    this.shown = 0;
    this.refused = 0;
  }

  /**
   * How many connectors flow, on screen or not.
   */
  get size(): number {
    return this.#ids.size;
  }

  /**
   * Calls `draw` with the id of each flowing connector whose bounds in `bounds` meet `view`, at
   * most `cap` of them, and counts the rest on screen as refused. A connector with no bounds
   * (gone, or hidden by a fold) is skipped and counted nowhere. A cap that is not a number above
   * zero lets none flow.
   */
  visit(
    bounds: ReadonlyMap<string, { readonly bounds: Rect }>,
    view: Rect,
    cap: number,
    draw: (id: string) => void,
  ): void {
    this.shown = 0;
    this.refused = 0;
    const most = cap > 0 ? cap : 0;
    for (const id of this.#ids) {
      const path = bounds.get(id);
      if (path === undefined || !rectsMeet(path.bounds, view)) continue;
      if (this.shown >= most) {
        this.refused++;
        continue;
      }
      draw(id);
      this.shown++;
    }
  }
}

/**
 * The parts of a page's canvas the layer uses: an `HTMLCanvasElement`, or a test's stand-in.
 */
export interface FlowCanvas {
  width: number;
  height: number;
  readonly style: object;
  setAttribute(name: string, value: string): void;
  getContext(kind: "2d"): FlowContext | null;
  remove(): void;
}

/**
 * Where the layer puts its canvas: a page element that takes a child.
 */
export interface FlowLayerHost<Canvas extends FlowCanvas> {
  readonly ownerDocument: { createElement(tag: "canvas"): Canvas };
  appendChild(child: Canvas): unknown;
}

/**
 * The 2D canvas the flowing lines draw on, over the connectors and under the labels and the
 * overlay. `begin` clears it and sets the camera, `line` draws one connector, `end` restores the
 * context; a frame with nothing flowing after another such frame costs nothing (`rest`).
 */
export class FlowLayer<Canvas extends FlowCanvas = FlowCanvas> {
  readonly canvas: Canvas;
  readonly #context: FlowContext | null;
  readonly #dash: number[] = [0, 1];
  /**
   * Whether the canvas holds anything, so one that is blank is not cleared again.
   */
  #drawn = false;

  constructor(host: FlowLayerHost<Canvas>) {
    const canvas = host.ownerDocument.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.setAttribute("data-layer", "connector-flow");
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
   * Clears the canvas, resizing it to a board of `size` CSS pixels at `resolution` device pixels
   * each, and puts the camera on the context. Answers false when the page gave no 2D context.
   */
  begin(
    camera: Camera,
    size: { readonly width: number; readonly height: number; readonly resolution: number },
  ): boolean {
    const context = this.#context;
    if (context === null) return false;
    const width = Math.max(1, Math.round(size.width * size.resolution));
    const height = Math.max(1, Math.round(size.height * size.resolution));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    const scale = camera.zoom * size.resolution;
    context.setTransform(scale, 0, 0, scale, -camera.x * scale, -camera.y * scale);
    context.lineCap = "butt";
    context.lineJoin = "round";
    this.#drawn = true;
    return true;
  }

  /**
   * Draws one flowing connector. Call between `begin` and `end`.
   */
  line(
    path: ConnectorPath,
    look: FlowLook,
    width: number,
    color: string,
    time: number,
  ): void {
    if (this.#context === null) return;
    drawFlowLine(this.#context, this.#dash, path, look, width, color, time);
  }

  /**
   * Ends a frame: the dash and the alpha go back to their defaults.
   */
  end(): void {
    const context = this.#context;
    if (context === null) return;
    context.setLineDash(NO_DASH);
    context.lineDashOffset = 0;
    context.globalAlpha = 1;
  }

  /**
   * Clears the canvas once when nothing flows any more, and costs nothing after that.
   */
  rest(): void {
    const context = this.#context;
    if (context === null || !this.#drawn) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.#drawn = false;
  }

  /**
   * Takes the canvas off the page.
   */
  destroy(): void {
    this.canvas.remove();
  }
}
