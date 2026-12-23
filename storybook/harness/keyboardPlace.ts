/**
 * @module
 * A block added with no press point on a story's board (a key, the rail's Enter, the add menu),
 * placed as the app's board controller places it (`placeWithoutPoint`, #4086): in a free place
 * wholly in view, clear of the rail and every floating part the story registered, right of the
 * selection or of the last block placed this way, with the view following when nothing in view
 * is free.
 */
import type { BoardScene } from "@notorious/canvas";
import type { BlockKind } from "@notorious/model/blocks";
import { floatingRects, safeArea } from "../../packages/app/src/canvasInsets.ts";
import type { CanvasInsets } from "../../packages/app/src/canvasInsets.ts";
import {
  besideBox,
  cameraShowing,
  type ClearView,
  placeWithoutPoint,
} from "../../packages/app/src/clearPlace.ts";
import { addPlacement } from "../../packages/app/src/editing/entryRequests.ts";
import type { FakeBoard } from "./fakeBoard/fakeBoard.ts";

/**
 * The block each story board placed last with no press point, by its fake board.
 */
const LAST_PLACED = new WeakMap<FakeBoard, string>();

/**
 * What the board's room, camera and floating parts are now: the canvas less the parts along its
 * edges, and the parts that float. With no insets registered the whole canvas is the room.
 */
export function harnessView(scene: BoardScene, insets: CanvasInsets | undefined): ClearView {
  const parts = insets?.list() ?? [];
  return {
    camera: scene.camera,
    room: safeArea(scene.viewport, parts),
    parts: floatingRects(parts),
  };
}

/**
 * Adds a block of `kind` in its add tool's choice `variant` where the app would place it with no
 * press point, selects it and, when it had to go out of view, glides the view to show it.
 */
export function addWithoutPoint(
  scene: BoardScene,
  fake: FakeBoard,
  insets: CanvasInsets | undefined,
  kind: BlockKind,
  variant: string | undefined,
): void {
  const blocks = scene.blocks();
  const last = LAST_PLACED.get(fake);
  const beside = besideBox(blocks, scene.selection) ??
    besideBox(blocks, last === undefined ? [] : [last]);
  const view = harnessView(scene, insets);
  const placed = addPlacement(kind, true, undefined, undefined, variant);
  const spot = placeWithoutPoint(kind, blocks, placed, view, beside, scene.center());
  fake.addChosen(kind, spot.point, variant);
  const [id] = scene.selection;
  if (id === undefined) return;
  LAST_PLACED.set(fake, id);
  const box = spot.follow ? scene.block(id) : undefined;
  const camera = box === undefined ? null : cameraShowing(box, harnessView(scene, insets));
  if (camera !== null) scene.glideTo(camera);
}
