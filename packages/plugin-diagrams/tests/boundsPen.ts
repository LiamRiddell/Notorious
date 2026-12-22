/**
 * @module
 * A pen for the diagram's drawing tests: it keeps the bounds of what it fills and strokes, as the
 * canvas's renderer measures a shape, so a test reads a card's size without the renderer, which
 * only the canvas imports.
 */
import type { PenPaint, PenStroke, ShapePen } from "@notorious/canvas/plugin";

/**
 * A pen that keeps the bounds of what it fills and strokes, a stroke reaching half its width past
 * its path each way, as the canvas's renderer measures a shape.
 */
export class BoundsPen implements ShapePen {
  #traced: [number, number, number, number][] = [];
  #left = Infinity;
  #top = Infinity;
  #right = -Infinity;
  #bottom = -Infinity;

  /**
   * The width and height of everything drawn, 0 for nothing.
   */
  getLocalBounds(): { readonly width: number; readonly height: number } {
    const width = this.#right - this.#left;
    const height = this.#bottom - this.#top;
    return { width: width > 0 ? width : 0, height: height > 0 ? height : 0 };
  }

  rect(x: number, y: number, w: number, h: number): this {
    this.#traced.push([x, y, x + w, y + h]);
    return this;
  }

  roundRect(x: number, y: number, w: number, h: number): this {
    return this.rect(x, y, w, h);
  }

  circle(x: number, y: number, radius: number): this {
    return this.rect(x - radius, y - radius, radius * 2, radius * 2);
  }

  ellipse(x: number, y: number, across: number, down: number): this {
    return this.rect(x - across, y - down, across * 2, down * 2);
  }

  poly(points: number[]): this {
    for (let index = 0; index + 1 < points.length; index += 2) {
      this.moveTo(points[index] ?? 0, points[index + 1] ?? 0);
    }
    return this;
  }

  moveTo(x: number, y: number): this {
    return this.rect(x, y, 0, 0);
  }

  lineTo(x: number, y: number): this {
    return this.rect(x, y, 0, 0);
  }

  fill(_style: PenPaint): this {
    return this.#paint(0);
  }

  stroke(style: PenStroke): this {
    return this.#paint((style.width ?? 1) / 2);
  }

  #paint(reach: number): this {
    for (const [left, top, right, bottom] of this.#traced) {
      this.#left = Math.min(this.#left, left - reach);
      this.#top = Math.min(this.#top, top - reach);
      this.#right = Math.max(this.#right, right + reach);
      this.#bottom = Math.max(this.#bottom, bottom + reach);
    }
    this.#traced = [];
    return this;
  }
}
