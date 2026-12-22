/**
 * @module
 * The board's frames as a docked panel is handed them (#1644, ADR-0399): the rows of the order of
 * frames, which the core lists, and what painting a frame's picture needs, which the board paints
 * from its own scene and theme. The frames plugin's Frames panel reads them through
 * `BoardPanelProps.frames`, never the board's controller; the board keeps the rows and the
 * painting whether the plugin is on or off, and with it off nothing asks for them.
 *
 * ```mermaid
 * flowchart LR
 *   CONTROLLER["Board controller"] --> FRAMES["BoardFrames"]
 *   FRAMES -->|"frames()"| ROWS["The order of frames: FrameRow[]"]
 *   FRAMES -->|"pictures"| PORTS["FramePictures: source, paint, size, url, revoke, now, wait"]
 *   CONTROLLER -->|"a change, the theme, closing"| WATCH["watch(stale, close)"]
 *   ROWS --> PANEL["A docked panel"]
 *   PORTS --> PANEL
 *   WATCH --> PANEL
 * ```
 */
import type { ImageSize, ImageSource } from "@notorious/canvas";
import type { FrameRow } from "../framesList.ts";

/**
 * What painting the pictures of frames needs from the board and the page.
 */
export interface FramePicturePorts {
  /**
   * What a picture of blocks `ids` and what they hold is painted from, or null before the board is
   * drawn.
   */
  source(ids: readonly string[]): ImageSource | null;
  /**
   * The PNG of `source` at `scale`, or null where the page cannot paint.
   */
  paint(
    source: ImageSource,
    scale: number,
  ): Promise<{ readonly png: Blob; readonly size: ImageSize } | null>;
  /**
   * The frame's size in board units, or undefined when it is not on the board.
   */
  size(id: string): { readonly w: number; readonly h: number } | undefined;
  /**
   * An address the page can show `png` at, and letting one go.
   */
  url(png: Blob): string;
  revoke(url: string): void;
  /**
   * The time now and a wait of `ms` milliseconds, the page's, so tests can drive them.
   */
  now(): number;
  wait(ms: number): Promise<void>;
}

/**
 * What hears the board for the pictures painted from it: each change to the board or its theme,
 * which makes every picture stale, and the board closing, after which nothing is painted.
 */
export interface FramePictureWatcher {
  stale(): void;
  close(): void;
}

/**
 * The board's painting of frames' pictures, and the changes that make them stale.
 */
export interface FramePictures extends FramePicturePorts {
  /**
   * Hears the board for `watcher`, which is told at once that the board is closed when it is
   * already; answers the call that stops it.
   */
  watch(watcher: FramePictureWatcher): () => void;
}

/**
 * The board's frames as a docked panel reads them.
 */
export interface BoardFrames {
  /**
   * The board's frames in the order of frames, nested ones under their frame.
   */
  frames(): readonly FrameRow[];
  /**
   * What their pictures are painted with; without it a view shows each frame's icon in place of
   * its picture.
   */
  readonly pictures?: FramePictures;
}
