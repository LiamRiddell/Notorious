/**
 * @module
 * The pictures of frames the Frames panel shows in its Thumbnails view (#104): each frame and
 * what it holds painted as Copy as image paints the selection (ADR-0098), small, one frame at a
 * time, only for the rows the panel asks for, and held as an object URL until the frame changes.
 * A change to the board marks every picture stale; the stale picture keeps showing until a new
 * one is painted, once the board has been quiet for QUIET_MS, so typing in a frame never repaints
 * on each keystroke. Painting goes a slice a moment, as an agent's picture does, so pan and zoom
 * keep their budget. The board hands the panel what it paints with and tells it of each change and of
 * closing (`FramePictures`, ADR-0399); the pictures of one board are kept while the board is open,
 * whether the panel is or not.
 *
 * ```mermaid
 * flowchart LR
 *   BOARD["The board's FramePictures"] -->|"thumbnailsOf, once a board"| PANEL["Rows in view: want(ids)"]
 *   PANEL --> QUEUE["Missing or stale, in order"]
 *   QUEUE --> PAINT["paint(source, scale): one frame at a time"]
 *   PAINT --> URL["Object URL, the old one revoked"] --> PANEL
 *   CHANGE["A change to the board: watch, stale()"] -->|"quiet for QUIET_MS"| QUEUE
 * ```
 */
import type { FramePicturePorts, FramePictures } from "@notorious/app/plugin";
import { fallbackWhenExpected } from "@notorious/validation/errors";

/**
 * The box a picture is fitted to, in CSS pixels: the panel's width inside its padding, and 16 by 9.
 */
export const THUMBNAIL_BOX = Object.freeze({ width: 232, height: 130 });

/**
 * How many device pixels a CSS pixel of a picture is painted at, so it is sharp on a 2x screen.
 */
export const THUMBNAIL_DENSITY = 2;

/**
 * How long the board must be quiet, in milliseconds, before stale pictures are painted again.
 */
export const QUIET_MS = 800;

/**
 * The most pictures held at once; the ones asked for longest ago are let go first.
 */
export const MAX_THUMBNAILS = 300;

/**
 * The scale a frame `w` by `h` is painted at to fit THUMBNAIL_BOX, padding included, at
 * THUMBNAIL_DENSITY; a size that is no number paints at the smallest scale.
 */
export function thumbnailScale(w: number, h: number, padding = 16): number {
  const across = THUMBNAIL_BOX.width / (w + padding * 2);
  const down = THUMBNAIL_BOX.height / (h + padding * 2);
  const fit = Math.min(across, down) * THUMBNAIL_DENSITY;
  return Number.isFinite(fit) && fit > 0
    ? Math.min(Math.max(fit, 0.001), THUMBNAIL_DENSITY)
    : 0.001;
}

/**
 * One frame's picture: its address, and whether a change since made it stale.
 */
interface Picture {
  url: string;
  stale: boolean;
}

/**
 * The frames' pictures for the Frames panel.
 */
export class FrameThumbnails {
  readonly #ports: FramePicturePorts;
  readonly #pictures = new Map<string, Picture>();
  readonly #listeners = new Set<() => void>();
  #wanted: readonly string[] = [];
  #painting = false;
  #quietSince = 0;
  #closed = false;
  #version = 0;

  constructor(ports: FramePicturePorts) {
    this.#ports = ports;
  }

  /**
   * The address of frame `id`'s picture, stale or not, or null while it has none.
   */
  url(id: string): string | null {
    const url = this.#pictures.get(id)?.url;
    return url === undefined || url === "" ? null : url;
  }

  /**
   * Goes up by one with each new picture, so a view reads the pictures again then alone.
   */
  get version(): number {
    return this.#version;
  }

  /**
   * Hears each new picture; answers the call that stops it.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /**
   * The frames whose rows are in view now, in order: those with no picture, or a stale one, are
   * painted, one at a time. At most MAX_THUMBNAILS are taken, so the pictures in view are never
   * let go to make room for each other.
   */
  want(ids: readonly string[]): void {
    if (this.#closed) return;
    this.#wanted = ids.slice(0, MAX_THUMBNAILS);
    // A picture in view is the last to be let go.
    for (const id of this.#wanted) {
      const picture = this.#pictures.get(id);
      if (picture === undefined) continue;
      this.#pictures.delete(id);
      this.#pictures.set(id, picture);
    }
    void this.#run();
  }

  /**
   * The board changed: every picture is stale, painted again once the board is quiet.
   */
  stale(): void {
    if (this.#closed) return;
    for (const picture of this.#pictures.values()) picture.stale = true;
    this.#quietSince = this.#ports.now();
    void this.#run();
  }

  /**
   * Lets every picture go; nothing is painted after.
   */
  close(): void {
    this.#closed = true;
    for (const picture of this.#pictures.values()) this.#ports.revoke(picture.url);
    this.#pictures.clear();
    this.#listeners.clear();
  }

  /**
   * Paints the wanted frames that need it, one at a time, until none does.
   */
  async #run(): Promise<void> {
    if (this.#painting) return;
    this.#painting = true;
    try {
      for (let next = this.#next(); next !== null && !this.#closed; next = this.#next()) {
        await this.#untilQuiet(next);
        if (this.#closed) return;
        await this.#paint(next);
      }
    } finally {
      this.#painting = false;
    }
  }

  /**
   * The first wanted frame with no picture or a stale one, or null.
   */
  #next(): string | null {
    for (const id of this.#wanted) {
      const picture = this.#pictures.get(id);
      if (picture === undefined || picture.stale) {
        if (this.#ports.size(id) !== undefined) return id;
      }
    }
    return null;
  }

  /**
   * Waits, for a stale picture, until the board has been quiet for QUIET_MS; a frame with no
   * picture yet is painted at once.
   */
  async #untilQuiet(id: string): Promise<void> {
    if (this.#pictures.get(id) === undefined) return;
    for (let left = this.#quietLeft(); left > 0 && !this.#closed; left = this.#quietLeft()) {
      await this.#ports.wait(left);
    }
  }

  /**
   * How long is left until the board has been quiet for QUIET_MS, in milliseconds.
   */
  #quietLeft(): number {
    return this.#quietSince + QUIET_MS - this.#ports.now();
  }

  /**
   * Paints frame `id`'s picture and tells the listeners; a frame the page cannot paint keeps the
   * picture it had, marked fresh so it is not tried again until the next change.
   */
  async #paint(id: string): Promise<void> {
    const size = this.#ports.size(id);
    const source = size === undefined ? null : this.#ports.source([id]);
    const painted = source === null || size === undefined
      ? null
      : await this.#ports.paint(source, thumbnailScale(size.w, size.h)).catch((error) =>
        // A canvas the page may not read or encode refuses with a DOMException.
        fallbackWhenExpected(error, null, DOMException)
      );
    if (this.#closed) return;
    const before = this.#pictures.get(id);
    if (painted === null) {
      if (before !== undefined) before.stale = false;
      else this.#pictures.set(id, { url: "", stale: false });
      return;
    }
    if (before !== undefined && before.url !== "") this.#ports.revoke(before.url);
    this.#pictures.delete(id);
    this.#pictures.set(id, { url: this.#ports.url(painted.png), stale: false });
    this.#letGoOldest();
    this.#version++;
    for (const listener of this.#listeners) listener();
  }

  /**
   * Lets the pictures asked for longest ago go, past MAX_THUMBNAILS; a picture in view stays.
   */
  #letGoOldest(): void {
    const inView = new Set(this.#wanted);
    for (const [id, picture] of this.#pictures) {
      if (this.#pictures.size <= MAX_THUMBNAILS) return;
      if (inView.has(id)) continue;
      if (picture.url !== "") this.#ports.revoke(picture.url);
      this.#pictures.delete(id);
    }
  }
}

/**
 * The pictures painted from each open board's `FramePictures`, kept as long as the board is.
 */
const HELD = new WeakMap<FramePictures, FrameThumbnails>();

/**
 * The pictures of the frames painted from `pictures`, made when a view first asks for them and
 * told of each change to the board and of its closing, as the board kept them before (#104).
 */
export function thumbnailsOf(pictures: FramePictures): FrameThumbnails {
  const held = HELD.get(pictures);
  if (held !== undefined) return held;
  const made = new FrameThumbnails(pictures);
  HELD.set(pictures, made);
  pictures.watch(made);
  return made;
}
