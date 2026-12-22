/**
 * @module
 * The board as drawn, as a board part reads it (`BoardPartHost.scene`, ADR-0364): the camera and
 * the viewport, the rectangle on screen, a block's rectangle where it is drawn (so what a part
 * pins to a block follows a drag frame by frame), a connector's ends and its point along the
 * straight line between them, the smallest block under a point and a block's name. The comments
 * plugin's pins read it (#208); the board's own picture of its pins does too, with the plugin on
 * or off.
 *
 * ```mermaid
 * flowchart LR
 *   SCENE["BoardScene"] --> VIEW["partSceneOf"]
 *   VIEW -->|"camera, viewport, visible"| PART["A board part"]
 *   VIEW -->|"lookup: block, connectorEnds, connectorPoint"| PINS["Pins and anchors"]
 *   VIEW -->|"blockAt, blockName"| PART
 * ```
 */
import type { BoardScene, Point } from "@notorious/canvas";
import { alongLine } from "@notorious/protocol";
import { blockName } from "../boardMirror.ts";
import { visibleRect } from "../startView.ts";
import type { BoardPartHost, BoardPartScene } from "./pagePlugin.ts";
import type { Bridge } from "../bridge.ts";

/**
 * The smallest block among `blocks` that holds `point`, by area (a card on a frame wins over the
 * frame), or undefined for none. A block with no size, or a point that is not a number, holds
 * nothing.
 */
export function smallestBlockAt(
  blocks: readonly {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  }[],
  point: Point,
): string | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
  let best: string | undefined;
  let area = Infinity;
  for (const block of blocks) {
    const inside = point.x >= block.x && point.x <= block.x + block.w && point.y >= block.y &&
      point.y <= block.y + block.h;
    if (inside && block.w * block.h > 0 && block.w * block.h < area) {
      best = block.id;
      area = block.w * block.h;
    }
  }
  return best;
}

/**
 * What a board part reads of `scene`: the camera and viewport, a block's rectangle and the point
 * along a connector (on the straight line between its ends, as the board works it out).
 */
export function partSceneOf(
  scene: Pick<
    BoardScene,
    "camera" | "viewport" | "block" | "connector" | "blocksMeeting" | "shownRect"
  >,
): BoardPartScene {
  // A free end is its own point; an end on a block is the middle of the block.
  const end = (target: string | Point): Point | undefined => {
    if (typeof target !== "string") return { x: target.x, y: target.y };
    const block = scene.block(target);
    return block === undefined ? undefined : { x: block.x + block.w / 2, y: block.y + block.h / 2 };
  };
  const ends = (id: string) => {
    const line = scene.connector(id);
    const from = line === undefined ? undefined : end(line.from);
    const to = line === undefined ? undefined : end(line.to);
    return from === undefined || to === undefined ? undefined : { from, to };
  };
  return {
    camera: scene.camera,
    viewport: scene.viewport,
    visible: () => visibleRect(scene.camera, scene.viewport),
    blockAt: (point) => smallestBlockAt(scene.blocksMeeting({ ...point, w: 0, h: 0 }), point),
    blockName: (id) => {
      const block = scene.block(id);
      return block === undefined ? undefined : blockName(block);
    },
    lookup: {
      // Where the block is drawn, so a pin follows a drag frame by frame (#208).
      block: (id) => scene.shownRect(id),
      connectorEnds: ends,
      connectorPoint: (id, along) => {
        const line = ends(id);
        return line === undefined ? undefined : alongLine(line.from, line.to, along);
      },
    },
  };
}

/**
 * The parts of a board host that go through the board's bridge (ADR-0538): `call` for a Core API
 * method and `follow` for a topic. The bridge is read when a part uses them and not when the parts
 * are made, since the board makes its parts before its bridge is set.
 */
export function partBridge(bridge: () => Bridge): Pick<BoardPartHost, "call" | "follow"> {
  return {
    call: (method, params) => bridge().call(method, params),
    follow: (topic, listener) => bridge().subscribe(topic, listener),
  };
}
