/**
 * @module
 * The board a story's plugin parts live with (ADR-0364), as the board controller hands it to them:
 * the story's scene for the blocks, the selection, the camera a follower moves (ADR-0373) and the
 * board as drawn (where the comments plugin pins a thread, #208), the status line for what a part
 * says, and whatever the story counts for a send. A story has no core, so a call a part makes is
 * never answered, as a step of a dot vote waits on a core that has not answered yet.
 */
import type { Tag } from "@notorious/protocol";
import type { BoardScene } from "@notorious/canvas";
import type { BoardPartHost } from "../../packages/app/src/plugins/pagePlugin.ts";
import { partSceneOf } from "../../packages/app/src/plugins/boardPartScene.ts";
import { frameRows } from "../../packages/app/src/framesList.ts";
import { FRAME } from "@notorious/model/blocks";
import type { BoardSnapshot } from "../../packages/app/src/types.ts";

/**
 * What a story's board part reads of the story's scene.
 */
export type HarnessPartScene = Pick<
  BoardScene,
  | "blocks"
  | "selection"
  | "camera"
  | "viewport"
  | "glideTo"
  | "block"
  | "setHighlighted"
  | "connector"
  | "blocksMeeting"
  | "shownRect"
  | "setCamera"
  | "setSelection"
>;

/**
 * The id of the board a story's plugin parts are told they live with.
 */
export const HARNESS_PART_BOARD = "01JB8Q00000000000000000STY";

/**
 * Who the person is to a story's parts, and what a send does: nothing unless the story counts it.
 */
export interface HarnessPartOptions {
  readonly session?: string;
  readonly send?: () => void;
  /**
   * The story's canvas, whose place on the page turns a canvas point into a window point.
   */
  readonly canvas?: () => HTMLElement | null;
  /**
   * Selects blocks as the story's board does; the scene's own selection when absent.
   */
  readonly select?: (ids: readonly string[]) => void;
  /**
   * Runs a page command as a key does (a presentation's keys); nothing runs when absent.
   */
  readonly command?: (name: string, input: unknown) => void;
}

/**
 * The host a story's board parts are made with, over `scene` and saying through `say`.
 */
export function harnessPartHost(
  scene: HarnessPartScene,
  say: (message: string) => void,
  options: HarnessPartOptions = {},
): BoardPartHost {
  return {
    now: () => performance.now(),
    send: () => options.send?.(),
    self: () => ({ session: options.session ?? "s1", name: "Sam" }),
    board: () => HARNESS_PART_BOARD,
    blocks: () => scene.blocks(),
    selection: () => scene.selection,
    say,
    // The tags plugin's highlight draws on the story's scene (#987).
    highlight: (ids) => scene.setHighlighted(ids),
    // The comments plugin pins a thread on the story's scene (#208).
    scene: () => partSceneOf(scene),
    // A story has no core: the call waits, and nothing is guessed in its place.
    call: () => new Promise<never>(() => {}),
    camera: () => scene.camera,
    viewport: () => scene.viewport,
    glide: (camera, duration) => scene.glideTo(camera, duration),
    blockRect: (id) => scene.block(id),
    // A story's pointer is never over the board, so what opens there opens in the middle.
    pointer: () => null,
    menuPoint: () => ({ x: scene.viewport.width / 2, y: scene.viewport.height / 2 }),
    toWindow: (at) => {
      const box = options.canvas?.()?.getBoundingClientRect();
      return { x: (box?.left ?? 0) + at.x, y: (box?.top ?? 0) + at.y };
    },
    // A bring in a story never waits on the person, as the harness's follower never did.
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
    // The presentations plugin's slides and its cut to each, as the board controller hands them.
    frames: () => frameRows(scene.blocks()),
    frameRect: (id) => {
      const block = scene.block(id);
      return block?.kind === FRAME.kind
        ? { x: block.x, y: block.y, w: block.w, h: block.h }
        : undefined;
    },
    setCamera: (camera) => scene.setCamera(camera),
    command: (name, input) => options.command?.(name, input),
    select: (ids) => options.select === undefined ? scene.setSelection(ids) : options.select(ids),
  };
}

/**
 * The snapshot a story's board parts are loaded with: the fake board's tags (#231), which the tags
 * plugin's highlight reads, its other fields empty. A story's board sends its parts no patch, so
 * it loads them again with the tags as they are whenever a part is reached.
 */
export function harnessSnapshot(tags: readonly Tag[]): BoardSnapshot {
  return {
    board: HARNESS_PART_BOARD,
    seq: 1,
    blocks: [],
    connectors: [],
    locks: [],
    presence: [],
    session: "s1",
    results: [],
    tags: [...tags],
  };
}
