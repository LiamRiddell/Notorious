/**
 * @module
 * What the scene's next frame owes (#1312). A frame is asked for by many things that change very
 * different parts of what is drawn: the board itself (a block moved, the camera), the overlay (the
 * hover, the selection's marks, others' selections), and other people's cursors, which glide on a
 * layer of their own. Each part is noted on its own, so a frame asked for only by moving cursors
 * draws the cursors and nothing else: with 15 writers pointing at a board where every block is
 * selected, the overlay is neither rebuilt nor painted again in those frames. A frame that draws
 * the board draws every part. A frame asked for only to run the frame's own steps (the light along
 * flowing connectors, work queued for the start of the frame) draws none of them.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["ask(part)"] --> DUE["What is owed"]
 *   DUE --> TAKE["take(): the frame's plan, nothing owed after"]
 *   TAKE -->|"board"| ALL["Board, overlay and cursors"]
 *   TAKE -->|"overlay"| OVERLAY["The overlay and the names' highlight"]
 *   TAKE -->|"peers"| PEERS["The cursors, then the renderer"]
 *   TAKE -->|"tick"| NONE["Only the frame's own steps"]
 * ```
 */

/**
 * A part of what is drawn that a frame can be asked for: the board itself, the overlay over it,
 * other people's cursors, or a tick that only runs the frame's own steps.
 */
export type FramePart = "board" | "overlay" | "peers" | "tick";

/**
 * Every part, in the order the frame draws them.
 */
export const FRAME_PARTS: readonly FramePart[] = Object.freeze([
  "board",
  "overlay",
  "peers",
  "tick",
]);

/**
 * What one frame draws: the board (which draws the overlay and the cursors too), else the overlay,
 * the cursors, both or neither. `render` says whether the renderer draws the stage at all.
 */
export interface FramePlan {
  readonly board: boolean;
  readonly overlay: boolean;
  readonly peers: boolean;
  readonly render: boolean;
}

/**
 * Whether `value` is one of the frame's parts. Anything else asks for nothing.
 */
export function isFramePart(value: unknown): value is FramePart {
  return typeof value === "string" && FRAME_PARTS.some((part) => part === value);
}

/**
 * The parts owed to the next frame. The first frame draws the board.
 */
export class FrameDue {
  #board = true;
  #overlay = false;
  #peers = false;

  /**
   * Notes `part` as owed to the next frame. A tick, or a value that is no part, owes nothing.
   */
  ask(part: FramePart): void {
    if (!isFramePart(part)) return;
    if (part === "board") this.#board = true;
    else if (part === "overlay") this.#overlay = true;
    else if (part === "peers") this.#peers = true;
  }

  /**
   * Whether the next frame draws the board.
   */
  get board(): boolean {
    return this.#board;
  }

  /**
   * Whether anything at all is owed: false once a frame has taken it all.
   */
  get owed(): boolean {
    return this.#board || this.#overlay || this.#peers;
  }

  /**
   * What the frame drawn now draws, leaving nothing owed: what it asks for while it draws is owed
   * to the frame after.
   */
  take(): FramePlan {
    const board = this.#board;
    const plan: FramePlan = {
      board,
      overlay: board || this.#overlay,
      peers: board || this.#peers,
      render: board || this.#peers,
    };
    this.#board = false;
    this.#overlay = false;
    this.#peers = false;
    return plan;
  }
}
