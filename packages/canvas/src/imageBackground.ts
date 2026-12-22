/**
 * @module
 * The background of an exported picture, filled a band of rows at a time (#3484): a picture 8,192
 * pixels square is 256 MB, and one `fillRect` over all of it in the first slice made the browser
 * touch every page of it in one frame. A few bands a slice let the fill share the slices' budget.
 */

/**
 * How many rows one fill covers: 128 rows of the widest picture are 4 MB.
 */
export const BACKGROUND_BAND_ROWS = 128;

/**
 * The part of a drawing context the background needs.
 */
export interface BackgroundContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
  fillRect(x: number, y: number, width: number, height: number): void;
}

/**
 * One picture's background, filled a band at a time. A null `color` is a transparent picture,
 * which has nothing behind its blocks (#236) and is filled at once.
 */
export class BackgroundBands {
  readonly #context: BackgroundContext;
  readonly #color: string | null;
  readonly #width: number;
  readonly #height: number;
  #row = 0;

  constructor(context: BackgroundContext, color: string | null, width: number, height: number) {
    this.#context = context;
    this.#color = color;
    this.#width = width;
    this.#height = height;
  }

  /**
   * Fills bands until `over` says the slice's budget has passed (checked after each band, so every
   * call fills at least one); answers whether the whole picture is filled.
   */
  fill(over: () => boolean): boolean {
    if (this.#color === null) return true;
    if (this.#row === 0) {
      this.#context.globalAlpha = 1;
      this.#context.fillStyle = this.#color;
    }
    while (this.#row < this.#height) {
      const rows = Math.min(BACKGROUND_BAND_ROWS, this.#height - this.#row);
      this.#context.fillRect(0, this.#row, this.#width, rows);
      this.#row += rows;
      if (over()) break;
    }
    return this.#row >= this.#height;
  }
}
