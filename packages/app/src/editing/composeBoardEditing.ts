/**
 * @module
 * The wiring of one board's editing: the edit controller over the scene, the kind instances and
 * whatever runs commands on the board. The app's board controller and the Storybook harness both
 * call it, so the stories measure the path the app takes (docs/architecture/block-modules.md,
 * The controller).
 *
 * ```mermaid
 * flowchart LR
 *   SCENE["BoardScene: blocks, pin, camera"] --> CONTROLLER["EditController"]
 *   INSTANCES["KindInstances: editStart, editEnd"] --> CONTROLLER
 *   RUN["run: the core, or the fake board"] --> CONTROLLER
 *   CONTROLLER --> LAYER["KitCards: the pinned editor"]
 * ```
 */
import type { BoardMessage } from "../boardMessage.ts";
import type { BoardScene, Point, Rect } from "@notorious/canvas";
import { mapParent, type MapRelation } from "@notorious/commands";
import type { NextStickyDirection } from "@notorious/model/blocks";
import { type CanvasInsets, readClearOfChrome } from "../canvasInsets.ts";
import type { CommandCall } from "../edits.ts";
import { type EditAction, type EditHost, type EditInstances } from "./editController/editTypes.ts";
import { EditController } from "./editController/editController.ts";
import type { LeaseHost } from "./editLease.ts";
import type { RunOutcome } from "./sessionSender.ts";

/**
 * What a board brings to its editing besides the scene.
 */
export interface BoardEditingParts {
  /**
   * The scene, once it is made; null before and after.
   */
  readonly scene: () => BoardScene | null;
  /**
   * The chrome over the canvas, which the zoom to read keeps the edited block clear of (#1577);
   * left out, the whole canvas is the room.
   */
  readonly insets?: CanvasInsets;
  readonly instances: EditInstances;
  run(calls: readonly CommandCall[], group: string | null): Promise<RunOutcome>;
  select(ids: readonly string[]): void;
  say(message: BoardMessage, action?: EditAction): void;
  /**
   * Puts the keyboard back on the board.
   */
  focusBoard(): void;
  /**
   * The change the last patch the page applied brought the board to.
   */
  seq(): number;
  /**
   * Hears where the caret's line is, in the window's pixels, each time typing or the arrows
   * move it: the context toolbar keeps clear of it.
   */
  caret?(rect: Rect): void;
  /**
   * Adds the next sticky beside sticky `id` and opens it, as Tab while typing in it asks (#205).
   */
  addNext?(id: string, direction: NextStickyDirection): void;
  /**
   * Adds a mind map child or sibling to block `id` and opens it, as Tab or Enter while typing in
   * it asks (#166).
   */
  addMapNode?(id: string, relation: MapRelation): void;
  /**
   * Begins, renews or ends the person's editing lock on a block (#143, ADR-0187); left out where
   * edits take no lock.
   */
  lease?: LeaseHost["lease"];
  /**
   * Breaks the agents' locks on a block for the person (#143); left out where edits offer no
   * Break lock.
   */
  breakLock?: EditHost["breakLock"];
}

/**
 * The edit controller of a board, over its scene.
 */
export function composeBoardEditing(parts: BoardEditingParts): EditController {
  const scene = parts.scene;
  // Every part reads the scene when it is called, so an edit made before the scene works later.
  return new EditController({
    block: (id) => scene()?.block(id),
    busy: () => scene()?.busy ?? false,
    lockedBy: (id) => scene()?.lockedBy(id),
    run: (calls, group) => parts.run(calls, group),
    pin: (id) => scene()?.setEditing(id),
    selection: () => scene()?.selection ?? [],
    select: (ids) => parts.select(ids),
    focusBoard: () => parts.focusBoard(),
    say: (message, action) => parts.say(message, action),
    later: (callback, ms) => {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    // Typing goes to the board once a frame (#119).
    frame: (callback) => {
      const frame = requestAnimationFrame(callback);
      return () => cancelAnimationFrame(frame);
    },
    toClient: (point: Point) => scene()?.toScreen(point) ?? null,
    readable: (id, textSize) => readClearOfChrome(scene(), parts.insets, id, textSize),
    reveal: (rect: Rect) => {
      scene()?.reveal(rect);
      parts.caret?.(rect);
    },
    listenToSurface: (element) => scene()?.listenToSurface(element) ?? (() => {}),
    seq: () => parts.seq(),
    drawnSize: (id) => scene()?.drawnSize(id),
    addNext: (id, direction) => parts.addNext?.(id, direction),
    // A line into a block from another makes that block its parent in a mind map (#166).
    mapParent: (id) => mapParent(scene()?.connectorsTouching(id) ?? [], id),
    addMapNode: (id, relation) => parts.addMapNode?.(id, relation),
    ...(parts.lease === undefined ? {} : { lease: parts.lease }),
    ...(parts.breakLock === undefined ? {} : { breakLock: parts.breakLock }),
    lockHolder: (id) => scene()?.lockHolder(id),
  }, parts.instances);
}
