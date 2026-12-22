/**
 * @module
 * What the presentations plugin keeps for one open board (ADR-0396): its presentation of the
 * board's frames as slides (#235), over the board as the board part's host hands it. The board's
 * frames in the order of frames are the core's (`BoardPartHost.frames`), which Duplicate's arrow
 * keys share; the part reads them again whenever they change (`framesChanged`), takes every key
 * while a presentation holds the screen (`screenKey`), moves the presentation to a slide a link
 * names (`follows`, #1253), and ends it when the plugin is turned off or the board closes.
 *
 * ```mermaid
 * flowchart LR
 *   HOST["BoardPartHost: frames, frameRect, camera, setCamera, select"] --> PRESENTER["Presenter"]
 *   PRESENTER -->|"publish"| SHOWN["SLIDE_SHOWN and the board store's presenting"]
 *   KEY["screenKey"] -->|"presentKey"| COMMAND["app.present.* through host.command"]
 * ```
 */
import {
  type BoardPart,
  type BoardPartHost,
  HOME_CAMERA,
  type KeyPress,
} from "@notorious/app/plugin";
import { presentKey, type PresentKeyAction } from "./presentation.ts";
import { Presenter } from "./presenter.ts";
import { SLIDE_COUNT, type SlideCountStore } from "./slideCount.ts";
import { SLIDE_SHOWN, type SlideShownStore } from "./slideShown.ts";

/**
 * A slide number past any presentation's last, which `app.present.go_to` holds at the last slide.
 */
export const PAST_THE_LAST = 1_000_000;

/**
 * The registered command each presentation key stands for, with its input.
 */
const KEY_CALLS: Readonly<
  Record<Exclude<PresentKeyAction, "nothing">, readonly [string, Record<string, unknown>]>
> = Object.freeze({
  next: ["app.present.next", {}],
  previous: ["app.present.previous", {}],
  first: ["app.present.go_to", { slide: 1 }],
  last: ["app.present.go_to", { slide: PAST_THE_LAST }],
  leave: ["app.present.leave", {}],
});

/**
 * What a block link reads of a board whose frames may be presented: whether they are, its id, its
 * blocks, and the presentation to move or end.
 */
export interface PresentedBoard {
  readonly presenting: boolean;
  readonly board: string;
  block(id: string): object | undefined;
  readonly presentation: Pick<Presenter, "showFrame" | "leave">;
}

/**
 * What a block link does while the frames are presented (#1253). A link to a slide of this board
 * moves the presentation to it; true, with nothing more to do. Any other link ends the
 * presentation first, which puts the view it started from back, so the jump starts from there;
 * false, to go on. A link to blocks of this board that are all gone leaves the presentation as it
 * is, for the jump to say so. With no presentation, false.
 */
export function movedPresentation(
  presented: PresentedBoard,
  board: string,
  blocks: readonly string[],
): boolean {
  if (!presented.presenting) return false;
  const here = board === presented.board;
  if (here && !blocks.some((id) => presented.block(id) !== undefined)) return false;
  const slide = here && blocks.length === 1 ? blocks[0] : undefined;
  if (slide !== undefined && presented.presentation.showFrame(slide)) return true;
  presented.presentation.leave();
  return false;
}

/**
 * The presentations plugin's part of one open board.
 */
export class PresentationsBoardPart implements BoardPart {
  /**
   * The board's presentation, which the plugin's commands step.
   */
  readonly presenter: Presenter;
  readonly #host: BoardPartHost;
  readonly #count: SlideCountStore;

  constructor(
    host: BoardPartHost,
    shown: SlideShownStore = SLIDE_SHOWN,
    count: SlideCountStore = SLIDE_COUNT,
  ) {
    this.#host = host;
    this.#count = count;
    this.presenter = new Presenter({
      frames: () => host.frames?.() ?? [],
      rect: (id) => host.frameRect?.(id),
      viewport: () => host.scene?.()?.viewport ?? { width: 0, height: 0 },
      camera: () => host.camera() ?? HOME_CAMERA,
      setCamera: (camera) => host.setCamera?.(camera),
      selection: () => host.selection(),
      select: (ids) => host.select?.(ids),
    }, {
      publish: (view) => shown.set(view),
      say: (message) => host.say(message),
    });
    this.#count.set(this.presenter.slideCount());
  }

  /**
   * The board's frames changed: the slides are read again, and their count is kept for the
   * Present button (ADR-0462).
   */
  framesChanged(): void {
    this.presenter.refresh();
    this.#count.set(this.presenter.slideCount());
  }

  /**
   * Every key while the frames are presented is the presentation's: a step, an end or leaving
   * runs its registered command (a held key steps once), any other key is kept from the board, and
   * a chord with Ctrl, Cmd or Alt is left to the window. Null while nothing is presented.
   */
  screenKey(press: KeyPress): "handled" | "ignored" | null {
    if (!this.presenter.active) return null;
    const action = presentKey(press);
    if (action === null) return "ignored";
    if (action !== "nothing" && press.repeat !== true) {
      const [command, input] = KEY_CALLS[action];
      this.#host.command?.(command, input);
    }
    return "handled";
  }

  /**
   * A link to `blocks` on `board` is followed: true when it moved the presentation to a slide.
   */
  follows(board: string, blocks: readonly string[]): boolean {
    return movedPresentation(
      {
        presenting: this.presenter.active,
        board: this.#host.board(),
        block: (id) => this.#host.blockRect(id),
        presentation: this.presenter,
      },
      board,
      blocks,
    );
  }

  /**
   * The plugin was turned off while the board is open: the presentation ends, and the view and
   * the selection it started from come back.
   */
  off(): void {
    this.presenter.leave();
    this.#count.set(0);
  }

  close(): void {
    this.presenter.leave();
    this.#count.set(0);
  }
}

/**
 * Makes the presentations part of one open board.
 */
export function presentBoardPart(host: BoardPartHost): BoardPart {
  return new PresentationsBoardPart(host);
}
