/**
 * @module
 * What the board paints the pictures of its frames with, for the Frames panel's Thumbnails view
 * (#104, ADR-0399): each frame and what it holds painted as Copy as image paints the selection
 * (ADR-0098), a slice a moment so pan and zoom keep their budget, and the board's changes, its
 * theme and its closing told to whatever paints from it. The frames plugin's panel keeps the
 * pictures; the board hands it only this.
 *
 * ```mermaid
 * flowchart LR
 *   CONTROLLER["Board controller"] -->|"source, size"| PICTURES["BoardFramePictures"]
 *   CONTROLLER -->|"stale(), close()"| PICTURES
 *   PICTURES -->|"watch(watcher)"| WATCHERS["What paints from it"]
 * ```
 */
import type { ImageSource } from "@notorious/canvas";
import { selectionPng } from "@notorious/canvas";
import { delay, nextTimerTurn } from "@notorious/common";
import type { FramePictures, FramePictureWatcher } from "./plugins/boardFrames.ts";

/**
 * What the board reads a picture from: its blocks, painted with what they hold, and a frame's size.
 */
export interface FramePictureBoard {
  source(ids: readonly string[]): ImageSource | null;
  size(id: string): { readonly w: number; readonly h: number } | undefined;
}

/**
 * The board's painting of its frames' pictures, and what it tells those who paint from it.
 */
export class BoardFramePictures implements FramePictures {
  readonly #board: FramePictureBoard;
  readonly #watchers = new Set<FramePictureWatcher>();
  #closed = false;

  constructor(board: FramePictureBoard) {
    this.#board = board;
  }

  source(ids: readonly string[]): ImageSource | null {
    return this.#board.source(ids);
  }

  paint(source: ImageSource, scale: number): ReturnType<FramePictures["paint"]> {
    return selectionPng(source, { scale, nextFrame: nextTimerTurn });
  }

  size(id: string): { readonly w: number; readonly h: number } | undefined {
    return this.#board.size(id);
  }

  url(png: Blob): string {
    return URL.createObjectURL(png);
  }

  revoke(url: string): void {
    URL.revokeObjectURL(url);
  }

  now(): number {
    return performance.now();
  }

  wait(ms: number): Promise<void> {
    return delay(ms);
  }

  watch(watcher: FramePictureWatcher): () => void {
    if (this.#closed) {
      watcher.close();
      return () => {};
    }
    this.#watchers.add(watcher);
    return () => void this.#watchers.delete(watcher);
  }

  /**
   * The board changed, or its theme did: every picture painted from it is stale.
   */
  stale(): void {
    for (const watcher of this.#watchers) watcher.stale();
  }

  /**
   * The board closed: what paints from it lets every picture go, and nothing is painted after.
   */
  close(): void {
    this.#closed = true;
    for (const watcher of this.#watchers) watcher.close();
    this.#watchers.clear();
  }
}
