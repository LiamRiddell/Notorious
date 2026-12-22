/**
 * @module
 * The textures board link cards show their linked board's preview in (ADR-0072, Rendering).
 * Each preview is painted once into a small texture, 160 by 100, which every card showing that
 * board shares, so 1,000 cards linking to ten boards hold ten textures. Painting is lazy and
 * spread out: a card on screen asks for its preview's texture, the request waits in a queue,
 * and the scene paints at most one a frame (`paintNext`), then draws again the cards that were
 * waiting for it. A card off screen never asks, so a board's previews cost nothing until seen.
 *
 * Today a preview is the linked board's tiles from the device's board summaries, the minimap
 * tiles the vault home draws until a preview image exists; an image read from the device-only
 * preview cache is painted the same way when that cache arrives.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Card as A card's sprite
 *   participant Textures as PreviewTextures
 *   participant Scene as BoardScene frame
 *   Card->>Textures: texture(preview, card id)
 *   Textures-->>Card: null, queued
 *   Scene->>Textures: paintNext(), at most one a frame
 *   Textures-->>Scene: the cards that were waiting
 *   Scene->>Card: draw again, the texture shown
 * ```
 */
import { CanvasSource, Texture } from "pixi.js";
import type { PictureSource } from "./blockSprite/spriteTypes.ts";
import { type LinkPreview, PREVIEW_FRAME } from "./linkLook.ts";
import { paintPreviewTiles, type TilesContext } from "./previewTiles.ts";
import type { PictureBitmap } from "./pictureLook.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * Paints one preview into a texture in a theme, or answers null when it cannot (no canvas to
 * paint on), after which the preview is never asked for again.
 */
export type PreviewPainter = (preview: LinkPreview, theme: SceneTheme) => Texture | null;

/**
 * A canvas to paint on, the size of the preview frame, with its 2D context: an OffscreenCanvas
 * where there is one, else a page canvas, else none (a test without a page).
 */
function previewCanvas(): {
  readonly resource: OffscreenCanvas | HTMLCanvasElement;
  readonly context: TilesContext;
} | null {
  const { width, height } = PREVIEW_FRAME;
  if (typeof OffscreenCanvas === "function") {
    const resource = new OffscreenCanvas(width, height);
    const context = resource.getContext("2d");
    return context === null ? null : { resource, context };
  }
  if (typeof document === "undefined") return null;
  const resource = document.createElement("canvas");
  resource.width = width;
  resource.height = height;
  const context = resource.getContext("2d");
  return context === null ? null : { resource, context };
}

/**
 * Paints a preview on a canvas of its own and makes a texture of it, or null with no canvas.
 */
export function paintPreview(preview: LinkPreview, theme: SceneTheme): Texture | null {
  const canvas = previewCanvas();
  if (canvas === null) return null;
  paintPreviewTiles(canvas.context, preview, theme);
  return new Texture({ source: new CanvasSource({ resource: canvas.resource }) });
}

/**
 * The previews painted so far and those waiting, shared by every card of one scene.
 */
export class PreviewTextures implements PictureSource {
  readonly #paint: PreviewPainter;
  #theme: SceneTheme;
  /**
   * Each preview painted, by key, or null for one that could not be painted.
   */
  readonly #textures = new Map<string, Texture | null>();
  /**
   * The previews waiting to be painted, oldest first.
   */
  readonly #queue = new Map<string, LinkPreview>();
  /**
   * The cards waiting for each preview, by key.
   */
  readonly #waiting = new Map<string, Set<string>>();

  /**
   * Each image's texture, by its decoded picture, made the first time it is shown (ADR-0117).
   */
  readonly #bitmaps = new WeakMap<PictureBitmap, Texture>();

  constructor(theme: SceneTheme, paint: PreviewPainter = paintPreview) {
    this.#theme = theme;
    this.#paint = paint;
  }

  /**
   * The texture of `preview`, or null while it waits to be painted (when `waiter` is told
   * through `paintNext`) or when it could not be painted.
   */
  texture(preview: LinkPreview, waiter: string): Texture | null {
    const key = preview.key;
    const known = this.#textures.get(key);
    if (known !== undefined) return known;
    if (!this.#queue.has(key)) this.#queue.set(key, preview);
    const waiting = this.#waiting.get(key);
    if (waiting === undefined) this.#waiting.set(key, new Set([waiter]));
    else waiting.add(waiter);
    return null;
  }

  /**
   * The texture of an image's decoded picture, made once and shared by every image showing it.
   */
  bitmap(bitmap: PictureBitmap): Texture | null {
    const known = this.#bitmaps.get(bitmap);
    if (known !== undefined) return known;
    if (!(bitmap.width > 0 && bitmap.height > 0)) return null;
    const texture = Texture.from(bitmap);
    this.#bitmaps.set(bitmap, texture);
    return texture;
  }

  /**
   * Paints the oldest preview waiting, at most one a call, and answers the cards that were
   * waiting for it.
   */
  paintNext(): readonly string[] {
    const next = this.#queue.entries().next();
    if (next.done === true) return [];
    const [key, preview] = next.value;
    this.#queue.delete(key);
    let painted: Texture | null = null;
    try {
      painted = this.#paint(preview, this.#theme);
    } catch (error) {
      // A preview that cannot be painted is shown as none, never as a broken card, and the
      // failure goes to the page's watchdog.
      reportError(error);
      painted = null;
    }
    this.#textures.set(key, painted);
    const waiting = [...(this.#waiting.get(key) ?? [])];
    this.#waiting.delete(key);
    return waiting;
  }

  /**
   * Whether a preview is waiting to be painted.
   */
  get pending(): boolean {
    return this.#queue.size > 0;
  }

  /**
   * How many previews are painted now, for tests and the story harness.
   */
  get painted(): number {
    return this.#textures.size;
  }

  /**
   * Paints in a new theme from now on: every texture goes, and each card asks again when it is
   * next drawn.
   */
  setTheme(theme: SceneTheme): void {
    this.#theme = theme;
    this.clear();
  }

  /**
   * Lets every texture and request go.
   */
  clear(): void {
    for (const texture of this.#textures.values()) texture?.destroy(true);
    this.#textures.clear();
    this.#queue.clear();
    this.#waiting.clear();
  }
}
