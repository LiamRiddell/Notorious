/**
 * @module
 * The lift a block that sits on the board as paper casts (a sticky, fiveStars 54): one soft
 * shadow, the `sticky-shadow` token measured from the reference whiteboard, drawn on the GPU as one
 * pre-blurred picture per shadow and radius, stretched under each block as a nine-slice sprite. The
 * corners keep their size and the edges stretch, so 10,000 stickies of any size share one small
 * texture, and nothing is blurred while the board pans or zooms. The sprite lives in the block's
 * own container, in board units, so the lift scales with the zoom as the paper does. A far tile
 * casts none: the lift is a few pixels on screen there, and dropping it keeps the far form one
 * tile.
 *
 * ```mermaid
 * flowchart LR
 *   TOKEN["sticky-shadow token (CSS box-shadow)"] --> READ["readShadow: layers"]
 *   READ --> PAINT["liftTexture: blurred once on a 2D canvas"]
 *   PAINT --> SLICE["NineSliceSprite under each block"]
 * ```
 */
import { colorToHex } from "@notorious/common";
import { CanvasSource, type Container, NineSliceSprite, Texture } from "pixi.js";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { BlockDrawing } from "./blocks/drawing.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * One layer of a shadow, in board units: its offset, blur and spread, and its color and opacity.
 */
export interface ShadowLayer {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread: number;
  readonly color: number;
  readonly alpha: number;
}

/**
 * A paper lift: the shadow's layers and the radius of the corners it follows, in board units.
 */
export interface PaperLift {
  readonly layers: readonly ShadowLayer[];
  readonly radius: number;
}

/**
 * The most layers read from a shadow; any after are left out.
 */
export const MAX_SHADOW_LAYERS = 4;

/**
 * The longest a shadow's offset, blur or spread may be, in board units; a longer one is refused.
 */
export const MAX_SHADOW_LENGTH = 64;

/**
 * The longest shadow text read, in characters; a longer one reads as no shadow.
 */
const MAX_SHADOW_TEXT = 1_000;

/**
 * One length of a shadow layer: a number with `px` or none, within MAX_SHADOW_LENGTH.
 */
function lengthOf(text: string): number | undefined {
  const match = /^(-?\d+(?:\.\d+)?)(px)?$/.exec(text);
  const value = match === null ? Number.NaN : Number(match[1]);
  return Number.isFinite(value) && Math.abs(value) <= MAX_SHADOW_LENGTH ? value : undefined;
}

/**
 * A layer's color: `rgba(r, g, b, a)` or `rgb(r, g, b)` or `#rrggbb`, or undefined.
 */
function colorOf(text: string): { readonly color: number; readonly alpha: number } | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(text)?.[1];
  if (hex !== undefined) return { color: Number.parseInt(hex, 16), alpha: 1 };
  const rgb = /^rgba?\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})(?:,\s*(\d*\.?\d+))?\)$/i.exec(text);
  if (rgb === null) return undefined;
  const [red, green, blue] = [rgb[1], rgb[2], rgb[3]].map((part) => Math.min(255, Number(part)));
  const alpha = rgb[4] === undefined ? 1 : Math.min(1, Math.max(0, Number(rgb[4])));
  return { color: ((red ?? 0) << 16) | ((green ?? 0) << 8) | (blue ?? 0), alpha };
}

/**
 * One layer from its text (`0 4px 8px -2px rgba(10, 10, 10, 0.08)`), or undefined for an inset
 * layer, a layer with no color, or anything else.
 */
function layerOf(text: string): ShadowLayer | undefined {
  const color = /(rgba?\([^)]*\)|#[0-9a-f]{6})\s*$/i.exec(text);
  if (color === null || /\binset\b/i.test(text)) return undefined;
  const paint = colorOf(color[1] ?? "");
  const lengths = text.slice(0, color.index).trim().split(/\s+/).map(lengthOf);
  if (paint === undefined || lengths.length < 2 || lengths.length > 4) return undefined;
  const [x, y, blur = 0, spread = 0] = lengths;
  if (x === undefined || y === undefined || blur === undefined || spread === undefined) {
    return undefined;
  }
  if (blur < 0) return undefined;
  return Object.freeze({ x, y, blur, spread, ...paint });
}

/**
 * A CSS `box-shadow` read into its layers, in order, at most MAX_SHADOW_LAYERS. A layer that does
 * not read (an inset one, a length past MAX_SHADOW_LENGTH, an unknown color) is left out, and
 * `none`, an empty text or one longer than any shadow reads as no layers.
 */
export function readShadow(css: string): readonly ShadowLayer[] {
  if (typeof css !== "string" || css.length > MAX_SHADOW_TEXT) return [];
  // Commas inside rgba() are not layer breaks: split only on those after a closing bracket or
  // a word, never inside one.
  const layers = css.trim().split(/,(?![^(]*\))/).map((part) => layerOf(part.trim()));
  return Object.freeze(
    layers.filter((layer): layer is ShadowLayer => layer !== undefined)
      .slice(0, MAX_SHADOW_LAYERS),
  );
}

/**
 * How far a lift reaches past the block's edge on any side, in board units: the largest offset,
 * blur and spread among its layers, rounded up.
 */
export function liftReach(lift: PaperLift): number {
  let reach = 0;
  for (const layer of lift.layers) {
    const offset = Math.max(Math.abs(layer.x), Math.abs(layer.y));
    reach = Math.max(reach, offset + layer.blur + Math.max(0, layer.spread));
  }
  return Math.ceil(reach);
}

/**
 * The calls of a 2D context a lift's shadows are painted with. The shadow fields are optional so
 * an exported image's context, which a test may stand in for without them, takes them as set.
 */
export interface ShadowContext {
  fillStyle: unknown;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  beginPath(): void;
  roundRect(x: number, y: number, w: number, h: number, radius: number): void;
  fill(): void;
  /**
   * The context's transform, as a 2D context answers it; a context without it is not transformed.
   */
  getTransform?(): Pick<DOMMatrix, "a" | "b" | "c" | "d">;
  /**
   * A context that writes a picture as vector shapes (the SVG export, #1735) draws the whole lift
   * itself, a shape that casts its shadow, in place of the canvas's trick of painting the shape
   * off the picture and throwing its shadow back.
   */
  dropShadow?(lift: PaperLift, box: LiftBox): void;
}

/**
 * The calls of a 2D context a lift's picture is painted with: its shadows, then its box cleared.
 */
interface LiftContext extends ShadowContext {
  globalCompositeOperation: string;
}

/**
 * How far left of a canvas's own pixels each layer's shape is painted at least, in pixels, so only
 * its shadow lands in it: past the widest picture an export makes (8,192 pixels) and the widest
 * the shape can be drawn on it. The distance is in pixels, as a shadow's offset is, never in board
 * units: a board wider than the distance, or a scale other than 1, would bring the shape itself
 * onto the picture as an opaque box.
 */
const AWAY_PIXELS = 16_384;

/**
 * How far inside the paper's box the picture keeps its corner slices, in board units: the paper's
 * corner radius or, when it is more, the width over which the shadow still fades inward from the
 * box's edge. A layer's fade lasts three sigmas, which is 1.5 times its blur, from the edge of its
 * own box; its offset and a negative spread move that edge further in.
 *
 * Past that width the shadow along an edge no longer changes, so the stretched middle of the nine
 * slices shows the whole of every side at the token's own opacity. The picture was once painted
 * from a box 2 pixels wide, so the blur spread all of its shadow thin and the board drew the lift
 * at a twentieth of the token's opacity below 35% while the kit's card drew all of it above.
 */
export function liftInner(lift: PaperLift): number {
  let inner = Number.isFinite(lift.radius) ? Math.ceil(Math.max(0, lift.radius)) : 0;
  for (const layer of lift.layers) {
    const fade = 1.5 * layer.blur + Math.max(Math.abs(layer.x), Math.abs(layer.y)) +
      Math.max(0, -layer.spread);
    inner = Math.max(inner, Math.ceil(fade));
  }
  return inner;
}

/**
 * The width of each corner slice of a lift's picture, in board units: its reach outside the box
 * and the inner width inside it that holds the corner's fade (`liftInner`).
 */
export function liftSlice(lift: PaperLift): number {
  return liftReach(lift) + liftInner(lift);
}

/**
 * The side of a lift's picture: a corner slice on each side and a 2 pixel stretched middle, in
 * which every shadow is the same along the edge.
 */
export function liftSide(lift: PaperLift): number {
  return liftSlice(lift) * 2 + 2;
}

/**
 * A box on a 2D canvas, in its units.
 */
export interface LiftBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Paints only the shadows of a lift's layers for the paper's rounded `box`: each layer's box is
 * painted far to the left and its shadow thrown back, so the box itself never lands on the
 * canvas. An exported image paints a sticky's lift with this, under its paper.
 *
 * A shadow's offset and blur are in the canvas's pixels and ignore the context's transform, while
 * the box is placed in board units and follows it. So the box is moved left by the local distance
 * that is `away` pixels on the canvas whatever the scale, rotation or flip, the offset is that many
 * pixels back plus the layer's own offset at the transform's scale, and the blur is scaled the same
 * way. A transform that cannot be inverted paints no shadow.
 */
export function paintLiftShadows(context: ShadowContext, lift: PaperLift, box: LiftBox): void {
  if (context.dropShadow !== undefined) return context.dropShadow(lift, box);
  const matrix = context.getTransform?.() ?? IDENTITY;
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  const scale = Math.sqrt(Math.abs(determinant));
  if (!Number.isFinite(scale) || scale <= 0) return;
  const radius = Math.max(0, Math.min(lift.radius, box.w / 2, box.h / 2));
  // The pixels from the box to the picture's left edge are at most its own width at this scale.
  const away = AWAY_PIXELS + (box.w + liftReach(lift) * 2) * scale;
  // The local step that moves the box `away` pixels left on the canvas, whatever the transform.
  const stepX = -away * matrix.d / determinant;
  const stepY = away * matrix.b / determinant;
  context.fillStyle = "#000000";
  for (const layer of lift.layers) {
    const grow = layer.spread;
    context.shadowColor = `rgba(${hexParts(layer.color)}, ${layer.alpha})`;
    context.shadowBlur = layer.blur * scale;
    context.shadowOffsetX = away + layer.x * scale;
    context.shadowOffsetY = layer.y * scale;
    context.beginPath();
    const w = Math.max(0, box.w + grow * 2);
    const h = Math.max(0, box.h + grow * 2);
    context.roundRect(box.x - grow + stepX, box.y - grow + stepY, w, h, Math.max(0, radius + grow));
    context.fill();
  }
  context.shadowColor = "rgba(0, 0, 0, 0)";
  context.shadowBlur = 0;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;
}

/**
 * No transform: a canvas painted at one pixel to a unit.
 */
const IDENTITY = Object.freeze({ a: 1, b: 0, c: 0, d: 1 });

/**
 * Paints a lift's picture on `context`, a square `liftSide` wide: its shadows round the paper's
 * box, then the box's own area cleared, as a CSS box-shadow never shows under its box.
 */
export function paintLift(context: LiftContext, lift: PaperLift): void {
  const reach = liftReach(lift);
  const side = liftSide(lift) - reach * 2;
  const box = { x: reach, y: reach, w: side, h: side };
  paintLiftShadows(context, lift, box);
  context.globalCompositeOperation = "destination-out";
  context.beginPath();
  context.roundRect(box.x, box.y, box.w, box.h, Math.max(0, Math.min(lift.radius, side / 2)));
  context.fill();
  context.globalCompositeOperation = "source-over";
}

/**
 * A color's red, green and blue as `r, g, b`.
 */
function hexParts(color: number): string {
  const hex = colorToHex(color).slice(1);
  return [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ");
}

/**
 * A canvas `side` wide with its 2D context: an OffscreenCanvas where there is one, else a page
 * canvas, else none (a test without a page).
 */
function liftCanvas(side: number): {
  readonly resource: OffscreenCanvas | HTMLCanvasElement;
  readonly context: LiftContext;
} | null {
  if (typeof OffscreenCanvas === "function") {
    const resource = new OffscreenCanvas(side, side);
    const context = resource.getContext("2d");
    return context === null ? null : { resource, context };
  }
  if (typeof document === "undefined") return null;
  const resource = document.createElement("canvas");
  resource.width = side;
  resource.height = side;
  const context = resource.getContext("2d");
  return context === null ? null : { resource, context };
}

/**
 * Each lift's texture, by its layers and radius, painted the first time a block casts it and
 * shared by every block after; null for a lift that could not be painted. A theme has one lift,
 * so the map holds one entry a theme seen.
 */
const TEXTURES = new Map<string, Texture | null>();

/**
 * The most lift textures kept; past it the map starts again, as a theme switch back and forth
 * never needs more than two.
 */
const MAX_TEXTURES = 8;

/**
 * Each lift object's texture once looked up, so 10,000 stickies drawn with one theme's lift read
 * a weak map rather than make a key each. Weak, so a theme let go takes its entry with it.
 */
const BY_LIFT = new WeakMap<PaperLift, Texture | null>();

/**
 * The key a lift's texture is kept by.
 */
function liftKey(lift: PaperLift): string {
  return JSON.stringify([lift.radius, lift.layers]);
}

/**
 * A lift's texture, painted once and shared, or null where there is no canvas to paint on or the
 * lift has no layers.
 */
export function liftTexture(lift: PaperLift): Texture | null {
  if (lift.layers.length === 0) return null;
  // The same lift object, as a theme hands every sticky, is answered without making its key.
  const seen = BY_LIFT.get(lift);
  if (seen !== undefined) return seen;
  const key = liftKey(lift);
  const known = TEXTURES.get(key);
  if (known !== undefined) {
    BY_LIFT.set(lift, known);
    return known;
  }
  if (TEXTURES.size >= MAX_TEXTURES) TEXTURES.clear();
  const canvas = liftCanvas(liftSide(lift));
  if (canvas === null) {
    TEXTURES.set(key, null);
    BY_LIFT.set(lift, null);
    return null;
  }
  paintLift(canvas.context, lift);
  const texture = new Texture({ source: new CanvasSource({ resource: canvas.resource }) });
  TEXTURES.set(key, texture);
  BY_LIFT.set(lift, texture);
  return texture;
}

/**
 * The sprite a block casts its lift with, made the first time it casts one and hidden while it
 * casts none, kept under the block's shape in its container.
 */
export class LiftSprite {
  #sprite: NineSliceSprite | null = null;
  #texture: Texture | null = null;
  /**
   * Where the sprite rests: its top, and how far the lift's shadow falls below the block, which a
   * picked up block deepens.
   */
  #rest = { top: 0, drop: 0 };

  /**
   * Shows the lift `drawing` gives `block` under it, `height` tall, while `shows` (the block is
   * drawn, and not as a far tile), or hides it.
   */
  cast(
    container: Container,
    drawing: Pick<BlockDrawing, "lift">,
    block: SceneBlock,
    theme: SceneTheme,
    shows: boolean,
    height: number,
  ): void {
    this.show(container, shows ? drawing.lift?.(block, theme) ?? null : null, block.w, height);
  }

  /**
   * Shows `lift` under a block `w` by `h`, or hides it for null. The sprite is put at the bottom
   * of `container`, under the shape, the first time it is made.
   */
  show(container: Container, lift: PaperLift | null, w: number, h: number): void {
    const texture = lift === null ? null : liftTexture(lift);
    if (lift === null || texture === null) {
      if (this.#sprite !== null) this.#sprite.visible = false;
      return;
    }
    const sprite = this.#spriteFor(container, texture, lift);
    const reach = liftReach(lift);
    this.#rest = { top: -reach, drop: Math.max(0, ...lift.layers.map((layer) => layer.y)) };
    sprite.position.set(-reach, -reach);
    sprite.width = w + reach * 2;
    sprite.height = h + reach * 2;
    sprite.visible = true;
  }

  /**
   * Lets the shadow fall farther while the block is picked up (#1820): at `share` of its rise, 0
   * resting and 1 held, the shadow is `factor` times as far below the block as at rest. Nothing for
   * a block that casts no lift. Only the sprite's place changes, so it draws nothing again.
   */
  deepen(share: number, factor: number): void {
    const sprite = this.#sprite;
    if (sprite === null || !sprite.visible || !Number.isFinite(share) || !Number.isFinite(factor)) {
      return;
    }
    const extra = Math.min(1, Math.max(0, share)) * Math.max(0, factor - 1) * this.#rest.drop;
    sprite.position.y = this.#rest.top + extra;
  }

  /**
   * The sprite, made with `texture` and its slices, or made again when the lift changed.
   */
  #spriteFor(container: Container, texture: Texture, lift: PaperLift): NineSliceSprite {
    const kept = this.#sprite;
    if (kept !== null && this.#texture === texture) return kept;
    // Each corner slice holds the reach and the corner's fade; the middle stretches. A block
    // narrower or shorter than the two slices it keeps squeezes them together.
    const slice = liftSlice(lift);
    const sprite = new NineSliceSprite({
      texture,
      leftWidth: slice,
      rightWidth: slice,
      topHeight: slice,
      bottomHeight: slice,
    });
    if (kept !== null) kept.destroy();
    container.addChildAt(sprite, 0);
    this.#sprite = sprite;
    this.#texture = texture;
    return sprite;
  }
}
