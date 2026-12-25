/**
 * @module
 * The labels drawn on connectors (#67, ADR-0176): each label sits at its place along its line, a
 * share of the drawn line's length from its start, on a chip in the board's color that hides the
 * line behind it, in the kit's `text-caption` type from the page's design tokens. A level label
 * stays level; an aligned one turns with the piece of line it sits on, never upside down. The
 * labels are plain elements in a layer over the connectors and the kit's cards and under the
 * frame names and the overlay, moved by the camera with one CSS transform, so a pan or a zoom
 * writes one style and the browser lays out the text, right to left text and line breaks
 * included, and only ever as text. Labels are drawn in board units, so they grow and shrink with
 * the board as card text does, and under LABEL_ZOOM, where they could not be read, none is drawn.
 *
 * ```mermaid
 * flowchart LR
 *   PATHS["Connectors on screen, their drawn lines"] -->|"placedLabels"| PLACES["Each label's point and angle"]
 *   PLACES -->|"show: add, change, remove"| LAYER["Connector label layer"]
 *   CAMERA["Every frame: the camera"] -->|"move: one transform"| LAYER
 * ```
 */
import { colorToHex, contrastRatio } from "@notorious/common";
import {
  type ConnectorLabel,
  type ConnectorPath,
  isBoardColor,
  LABEL_DEFAULT_SIZE,
} from "@notorious/model/blocks";
import { shownIn, wholeLine } from "./connectorClip.ts";
import { type SceneTheme } from "./sceneTheme.ts";
import { FALLBACK_THEME } from "./sceneThemeFallback.ts";
import type { Camera } from "./camera.ts";
import { type LiveStyle, liveStyle } from "./liveStyle.ts";
import { FALLBACK_LINE_TOKENS, type LineTokens } from "./lineTokens.ts";
import type { LabelElement } from "./nameLabels.ts";
import { canvasWords } from "./canvasWords.ts";

/**
 * The zoom under which no label is drawn: its text would be under four pixels high.
 */
export const LABEL_ZOOM = 0.3;

/**
 * A point on the board and the angle a label there is drawn at, in degrees.
 */
export interface LabelPoint {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
}

/**
 * One label as the layer draws it: the connector and label it is, its text, where, its type size
 * in board units and its text color as stored (`auto` for the theme's own, #108).
 */
export interface PlacedLabel extends LabelPoint {
  /**
   * The connector and the label, joined as `connector label`, unique on the board.
   */
  readonly key: string;
  readonly connector: string;
  readonly label: string;
  readonly text: string;
  readonly size: number;
  readonly color: string;
}

/**
 * How much larger than the caption size a label of `size` board units is drawn: its line height,
 * padding-free width limit and text all scale with it (#108). A size that is not a positive number
 * draws at the caption size.
 */
export function labelScale(size: number): number {
  return size > 0 && Number.isFinite(size) ? size / LABEL_DEFAULT_SIZE : 1;
}

/**
 * What a label's color is read against: the board's color and the palette, in the theme shown.
 */
export type LabelTheme = Pick<SceneTheme, "canvas" | "palette">;

/**
 * A label's text color as CSS in `theme` (#108): the theme's text color for `auto`; for a palette
 * color, whichever of its fill and its ink stands out more on the board, so pale red reads as its
 * deep ink on a light board and as its fill on a dark one; a hex code as it is. Anything else draws
 * in the theme's text color.
 */
export function labelTextColor(color: string, theme: LabelTheme = FALLBACK_THEME): string {
  if (/^#[0-9a-f]{6}$/.test(color)) return color;
  const swatch = isBoardColor(color) ? theme.palette.get(color) : undefined;
  if (swatch === undefined) return "var(--foreground)";
  const board = colorToHex(theme.canvas);
  const fill = colorToHex(swatch.fill);
  const ink = colorToHex(swatch.ink);
  return contrastRatio(ink, board) > contrastRatio(fill, board) ? ink : fill;
}

/**
 * An angle in degrees turned so text drawn at it reads left to right: within -90 to 90.
 */
export function readableAngle(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  let angle = ((degrees % 360) + 360) % 360;
  if (angle > 180) angle -= 360;
  if (angle > 90) angle -= 180;
  else if (angle < -90) angle += 180;
  return Object.is(angle, -0) ? 0 : angle;
}

/**
 * The point `share` of the way along a run of points by length, 0 its start and 1 its end, and
 * the direction of the piece it falls on in degrees; null for a run with no finite point. A run
 * of no length answers its first point.
 */
export function pointAlong(
  line: readonly { readonly x: number; readonly y: number }[],
  share: number,
): LabelPoint | null {
  const first = line[0];
  if (first === undefined || !Number.isFinite(first.x) || !Number.isFinite(first.y)) return null;
  const lengths: number[] = [];
  let total = 0;
  for (let at = 1; at < line.length; at++) {
    const from = line[at - 1] ?? first;
    const to = line[at] ?? first;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    lengths.push(Number.isFinite(length) ? length : 0);
    total += lengths[lengths.length - 1] ?? 0;
  }
  if (!(total > 0)) return { x: first.x, y: first.y, angle: 0 };
  let left = Math.min(Math.max(Number.isFinite(share) ? share : 0.5, 0), 1) * total;
  for (let at = 1; at < line.length; at++) {
    const length = lengths[at - 1] ?? 0;
    const from = line[at - 1] ?? first;
    const to = line[at] ?? first;
    // The point falls on this piece, or on the last piece at the very end.
    if (left <= length || at === line.length - 1) {
      const part = length > 0 ? Math.min(left / length, 1) : 0;
      const angle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
      return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, angle };
    }
    left -= length;
  }
  return { x: first.x, y: first.y, angle: 0 };
}

/**
 * The share of a run of points' length, 0 to 1, at the point on it nearest `point`: where a label
 * added there sits. A run of no length, or a point that is not a number, answers the middle.
 */
export function shareAlong(
  line: readonly { readonly x: number; readonly y: number }[],
  point: { readonly x: number; readonly y: number },
): number {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return 0.5;
  let total = 0;
  let best = Infinity;
  let bestAt = 0;
  for (let at = 1; at < line.length; at++) {
    const from = line[at - 1];
    const to = line[at];
    if (from === undefined || to === undefined) continue;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (!Number.isFinite(length)) continue;
    // The nearest point of this piece, as a part of it from 0 to 1.
    const part = length > 0
      ? Math.min(Math.max(((point.x - from.x) * dx + (point.y - from.y) * dy) / length ** 2, 0), 1)
      : 0;
    const away = Math.hypot(from.x + dx * part - point.x, from.y + dy * part - point.y);
    if (away < best) {
      best = away;
      bestAt = total + length * part;
    }
    total += length;
  }
  return total > 0 ? Math.min(Math.max(bestAt / total, 0), 1) : 0.5;
}

/**
 * How wide a label's chip is and how high, in board units, for text whose lines measure as
 * `width` says: its widest line and its padding, never wider than a label wraps at, a caption line
 * a line of text, as `tokens` measure them. Long lines that wrap on the board make it taller than
 * this answers; a press is hit against the chip as measured here.
 */
export function labelSize(
  text: string,
  width: (line: string, size: number) => number,
  size: number = LABEL_DEFAULT_SIZE,
  tokens: LineTokens = FALLBACK_LINE_TOKENS,
): { w: number; h: number } {
  const scale = labelScale(size);
  const lines = text.split("\n");
  const widest = Math.max(0, ...lines.map((line) => width(line, scale * LABEL_DEFAULT_SIZE)));
  return {
    w: Math.min(tokens.labelWidth * scale, widest + 2 * tokens.labelPadX),
    h: lines.length * tokens.labelLine * scale + 2 * tokens.labelPadY,
  };
}

/**
 * The label of `labels` whose chip holds board point `point`, the last drawn when chips overlap
 * (the one on top), or undefined over none. A turned chip is hit in its own frame.
 */
export function labelUnder(
  labels: Iterable<PlacedLabel>,
  point: { readonly x: number; readonly y: number },
  width: (line: string, size: number) => number,
  tokens: LineTokens = FALLBACK_LINE_TOKENS,
): PlacedLabel | undefined {
  let found: PlacedLabel | undefined;
  for (const label of labels) {
    const { w, h } = labelSize(label.text, width, label.size, tokens);
    const turn = -label.angle * Math.PI / 180;
    const dx = point.x - label.x;
    const dy = point.y - label.y;
    // The point in the chip's own frame: turned back about its middle.
    const x = dx * Math.cos(turn) - dy * Math.sin(turn);
    const y = dx * Math.sin(turn) + dy * Math.cos(turn);
    if (Math.abs(x) <= w / 2 && Math.abs(y) <= h / 2) found = label;
  }
  return found;
}

/**
 * Where each of a connector's labels is drawn on its path: at its place along the drawn line,
 * level or turned with its piece of line, never upside down.
 */
export function placedLabels(
  connector: string,
  path: ConnectorPath,
  labels: readonly ConnectorLabel[],
): PlacedLabel[] {
  return labels.flatMap((label) => {
    const point = pointAlong(wholeLine(path), label.position);
    // A label the clipping frame cuts away is not drawn (#1102).
    if (point === null || (path.clip !== undefined && !shownIn(point, path.clip.rects))) return [];
    return [{
      key: `${connector} ${label.id}`,
      connector,
      label: label.id,
      text: label.text,
      x: point.x,
      y: point.y,
      angle: label.orientation === "aligned" ? readableAngle(point.angle) : 0,
      size: label.size ?? LABEL_DEFAULT_SIZE,
      color: label.color ?? "auto",
    }];
  });
}

/**
 * A label dragged along its line (#108): the place it is drawn at, a share of the line's length,
 * and whether it was let go there and sent, so it waits for the board to hold it there.
 */
export interface LabelMove {
  readonly connector: string;
  readonly label: string;
  readonly position: number;
  readonly sent: boolean;
}

/**
 * `labels` with label `id` at `position` (#108), drawn there while it is dragged; the others,
 * and labels with no such label, as they are. A place that is not a number from 0 to 1 moves
 * nothing.
 */
export function movedLabel(
  labels: readonly ConnectorLabel[],
  id: string,
  position: number,
): readonly ConnectorLabel[] {
  if (!(position >= 0 && position <= 1)) return labels;
  return labels.map((label) => label.id === id ? { ...label, position } : label);
}

/**
 * Whether two placed labels draw the same.
 */
export function samePlace(one: PlacedLabel, other: PlacedLabel): boolean {
  return one.x === other.x && one.y === other.y && one.angle === other.angle &&
    one.text === other.text && one.size === other.size && one.color === other.color;
}

/**
 * The style of one label: centered on its point and turned about it, in board units.
 */
export function placedStyle(
  label: PlacedLabel,
  theme: LabelTheme = FALLBACK_THEME,
): Record<string, string> {
  // Turned about its point, then centered on it in its own turned frame.
  const turn = label.angle === 0 ? "" : ` rotate(${label.angle}deg)`;
  // The caption size reads the kit's tokens; any other scales the caption's line and width.
  const scale = labelScale(label.size);
  const caption = scale === 1;
  return {
    transform: `translate(${label.x}px, ${label.y}px)${turn} translate(-50%, -50%)`,
    fontSize: caption ? "var(--text-caption-size)" : `${label.size}px`,
    lineHeight: scaledToken("--text-caption-line", scale),
    maxWidth: scaledToken("--connector-label-width", scale),
    color: labelTextColor(label.color, theme),
  };
}

/**
 * The CSS length of `token` for a label `scale` times the caption size.
 */
function scaledToken(token: string, scale: number): string {
  return scale === 1 ? `var(${token})` : `calc(var(${token}) * ${scale})`;
}

/**
 * What a label being typed adds to its look: it takes the pointer, shows a text cursor and is
 * ringed in the selection's color.
 */
const EDITING_STYLE: Readonly<Record<string, string>> = Object.freeze({
  pointerEvents: "auto",
  cursor: "text",
  outline: "var(--stroke-emphasis) solid var(--selection)",
  outlineOffset: "var(--stroke-hairline)",
});

/**
 * The style every label shares: the kit's caption type on a chip in the board's color, which
 * hides the line behind it, wrapping past `connector-label-width` and keeping the text's line breaks.
 */
const LABEL_STYLE: Readonly<Record<string, string>> = Object.freeze({
  position: "absolute",
  left: "0",
  top: "0",
  boxSizing: "border-box",
  transformOrigin: "0 0",
  maxWidth: "var(--connector-label-width)",
  width: "max-content",
  padding: "var(--space-0-5) var(--space-1)",
  borderRadius: "var(--radius-xs)",
  background: "var(--canvas)",
  color: "var(--foreground)",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  textAlign: "center",
  unicodeBidi: "isolate",
  font: "var(--text-caption-weight) var(--text-caption-size) / var(--text-caption-line) " +
    "var(--font-canvas, sans-serif)",
});

/**
 * The layer of connector labels over one board, on the page's elements unless a test gives its
 * own.
 */
export class ConnectorLabelLayer<Label extends LabelElement<Label> = HTMLElement> {
  readonly element: Label;
  readonly #root: Label;
  readonly #labels = new Map<string, { element: Label; placed: PlacedLabel }>();
  /**
   * The label being edited, by key: its element is the editor, which `show` neither writes nor
   * takes away until the edit ends.
   */
  #editing: { key: string; element: Label } | null = null;
  #transform = "";
  /**
   * The theme the labels' colors are read in (#108).
   */
  #theme: LabelTheme = FALLBACK_THEME;
  readonly #live: LiveStyle;

  /**
   * Adds the layer to `host`, over the connectors and the cards and before `before`.
   */
  constructor(host: Label, before: Label | null = null) {
    const element = host.ownerDocument.createElement("div");
    element.setAttribute("aria-hidden", "true");
    Object.assign(element.style, {
      position: "absolute",
      inset: "0",
      overflow: "hidden",
      pointerEvents: "none",
      zIndex: "var(--z-local-raise)",
    });
    const root = host.ownerDocument.createElement("div");
    Object.assign(root.style, {
      position: "absolute",
      left: "0",
      top: "0",
      transformOrigin: "0 0",
    });
    element.appendChild(root);
    host.insertBefore(element, before);
    this.element = element;
    this.#root = root;
    // The camera moves every label by a stylesheet rule, never the root's own style (#159).
    this.#live = liveStyle(root);
  }

  /**
   * Reads every label's color in `theme` from now on, drawing those shown again in it (#108).
   */
  setTheme(theme: LabelTheme): void {
    if (theme === this.#theme) return;
    this.#theme = theme;
    for (const { element, placed } of this.#labels.values()) {
      element.style.color = labelTextColor(placed.color, theme);
    }
  }

  /**
   * Moves every label with the camera: one transform.
   */
  move(camera: Camera): void {
    const { x, y, zoom } = camera;
    if (![x, y, zoom].every(Number.isFinite) || zoom <= 0) return;
    const transform = `translate(${-x * zoom}px, ${-y * zoom}px) scale(${zoom})`;
    if (transform === this.#transform) return;
    this.#transform = transform;
    this.#live.style.setProperty("transform", transform);
  }

  /**
   * Draws exactly `labels`: a label that is new is added, one that moved or changed is drawn
   * again, and one not in the list is taken away.
   */
  show(labels: readonly PlacedLabel[]): void {
    const kept = new Set<string>();
    const editing = this.#editing?.key;
    if (editing !== undefined) kept.add(editing);
    for (const label of labels) {
      if (label.key === editing) continue;
      kept.add(label.key);
      const entry = this.#labels.get(label.key);
      if (entry !== undefined && samePlace(entry.placed, label)) continue;
      const element = entry?.element ?? this.#add(label);
      Object.assign(element.style, placedStyle(label, this.#theme));
      if (element.textContent !== label.text) element.textContent = label.text;
      this.#labels.set(label.key, { element, placed: label });
    }
    for (const [key, entry] of this.#labels) {
      if (kept.has(key)) continue;
      entry.element.remove();
      this.#labels.delete(key);
    }
  }

  /**
   * A new label's element, in the layer.
   */
  #add(label: PlacedLabel): Label {
    const element = this.#root.ownerDocument.createElement("div");
    Object.assign(element.style, LABEL_STYLE);
    element.dataset["labelOf"] = label.connector;
    element.dataset["label"] = label.label;
    element.setAttribute("dir", "auto");
    this.#root.appendChild(element);
    return element;
  }

  /**
   * Makes the element of `label` the label's editor, adding one at its place for a label not on
   * the board yet: its text can be typed into and it takes the pointer, and `show` leaves it be
   * until `endEdit`. Answers the element.
   */
  edit(label: PlacedLabel): Label {
    this.endEdit();
    const entry = this.#labels.get(label.key);
    const element = entry?.element ?? this.#add(label);
    // Ringed in the selection's color, as the line it sits on is, not the browser's own ring.
    Object.assign(element.style, placedStyle(label, this.#theme), EDITING_STYLE);
    if (entry === undefined) element.textContent = label.text;
    element.setAttribute("contenteditable", "plaintext-only");
    element.setAttribute("role", "textbox");
    element.setAttribute("aria-label", canvasWords().label());
    element.setAttribute("spellcheck", "true");
    // The layer is hidden from assistive technology but for the label typed into.
    this.element.setAttribute("aria-hidden", "false");
    this.#labels.set(label.key, { element, placed: label });
    this.#editing = { key: label.key, element };
    // The layer takes no pointer, but its editor, which says so for itself, does.
    return element;
  }

  /**
   * Ends the edit: its element is a drawn label again, or goes when the label is not drawn.
   */
  endEdit(): void {
    const editing = this.#editing;
    if (editing === null) return;
    this.#editing = null;
    const { element } = editing;
    element.setAttribute("contenteditable", "false");
    element.setAttribute("role", "presentation");
    this.element.setAttribute("aria-hidden", "true");
    Object.assign(element.style, { pointerEvents: "none", cursor: "", outline: "" });
    // Drawn afresh at the next `show`, with what the board holds.
    element.remove();
    this.#labels.delete(editing.key);
  }

  /**
   * The key of the label being edited, or null.
   */
  editing(): string | null {
    return this.#editing?.key ?? null;
  }

  /**
   * The labels drawn now, by `connector label`, as the layer last drew them.
   */
  drawn(): ReadonlyMap<string, PlacedLabel> {
    return new Map([...this.#labels].map(([key, entry]) => [key, entry.placed]));
  }

  /**
   * Takes the layer off the page.
   */
  destroy(): void {
    this.#labels.clear();
    this.#live.release();
    this.element.remove();
  }
}
