/**
 * @module
 * Find on the board wired to a board on screen (#210): the host `BoardFind` needs, made from the
 * controller's pieces. The search goes to the core (`search.query`, this board only), where a
 * block sits comes from the scene, the outlines and dimming go to the scene, and the camera goes
 * to the current match through `cameraForMatch`, over 200 ms (at once with reduced motion).
 * Content a hidden frame holds is found but not drawn, so stepping to it centers its frame
 * instead, and nothing is revealed.
 */
import type { BoardMessage } from "./boardMessage.ts";
import { type BoardScene, type Rect } from "@notorious/canvas";
import { hidesContents } from "@notorious/model/blocks";
import { MAX_SEARCH_HITS } from "@notorious/protocol";
import type { Bridge } from "./bridge.ts";
import { BoardFind, type FindHost, type FindView, type FoundPlace } from "./boardFind.ts";
import { type CanvasInsets, safeArea } from "./canvasInsets.ts";
import { cameraForMatch } from "./findCamera.ts";
import { DURATION } from "@notorious/ui/motion";

/**
 * How long the camera takes to reach a match, in milliseconds: `duration-base`.
 */
export const FIND_GLIDE_MS: number = DURATION["duration-base"];

/**
 * The pieces of a board on screen that Find reads and moves.
 */
export interface FindParts {
  /**
   * Asks for the blocks matching a query on this board: `searchThroughCore` in the app, a stand-in
   * in a story.
   */
  readonly search: FindHost["search"];
  readonly scene: () => BoardScene | null;
  readonly insets: CanvasInsets;
  readonly publish: (view: FindView | null) => void;
  readonly endEdit: () => void;
  /**
   * Runs `board.text.replace` as the person: what it did, or null when the board refused it.
   */
  readonly replace: FindHost["replace"];
  readonly select: (blocks: readonly string[], connectors: readonly string[]) => void;
  readonly say: (message: BoardMessage) => void;
}

/**
 * The search over the core: this board's blocks matching a query, from the vault's index, the best
 * `MAX_SEARCH_HITS` of them, and how many boards of the vault are still being read.
 */
export function searchThroughCore(bridge: Pick<Bridge, "call">, board: string): FindHost["search"] {
  return async (query, kinds) => {
    const answer = await bridge.call("search.query", {
      query,
      limit: MAX_SEARCH_HITS,
      kinds,
      boards: [board],
    });
    return {
      ids: answer.hits.map((hit) => hit.id),
      total: answer.total,
      reading: answer.reading,
      savedIndexOff: answer.savedIndexOff,
    };
  };
}

/**
 * The block holding `id` that hides its contents and is not itself inside one: the frame to show
 * for content a hidden frame holds. Undefined when no holder hides it. A loop in the holders is
 * walked once.
 */
export function hidingFrame(
  scene: Pick<BoardScene, "block">,
  id: string,
): Rect | undefined {
  const seen = new Set<string>([id]);
  let found: Rect | undefined;
  for (let holder = scene.block(id)?.parent; typeof holder === "string";) {
    if (seen.has(holder)) break;
    seen.add(holder);
    const block = scene.block(holder);
    if (block === undefined) break;
    if (hidesContents(block)) {
      found = { x: block.x, y: block.y, w: block.w, h: block.h };
    }
    holder = block.parent;
  }
  return found;
}

/**
 * Where a block or connector is, for the reading order and the camera.
 */
function placeIn(scene: BoardScene, id: string): FoundPlace | undefined {
  const block = scene.block(id);
  if (block !== undefined) {
    return { kind: block.kind, x: block.x, y: block.y, hidden: scene.concealed(id) };
  }
  const rect = scene.placeOf(id);
  return rect === undefined
    ? undefined
    : { kind: "connector", x: rect.x, y: rect.y, hidden: false };
}

/**
 * The find over a board on screen.
 */
export function boardFind(parts: FindParts): BoardFind {
  // Each piece of the host reads the scene when it is called, since the scene may not exist yet or
  // may have been replaced when the board was reopened.
  const host: FindHost = {
    search: parts.search,
    place: (id) => {
      const scene = parts.scene();
      return scene === null ? undefined : placeIn(scene, id);
    },
    publish: parts.publish,
    show: (found) => parts.scene()?.setFound(found),
    go: (id) => {
      const scene = parts.scene();
      if (scene === null) return;
      const target = hidingFrame(scene, id) ?? scene.placeOf(id) ?? scene.block(id);
      if (target === undefined) return;
      const room = safeArea(scene.viewport, parts.insets.list());
      const camera = cameraForMatch(target, scene.camera, room);
      // A match on a collapsed card opens that card's peek on arrival, so the text is read where
      // it is without expanding the card for everyone (#771).
      if (scene.block(id)?.collapsed === true) scene.glideToPeek(camera, id, FIND_GLIDE_MS);
      else scene.glideTo(camera, FIND_GLIDE_MS);
    },
    select: parts.select,
    replace: parts.replace,
    endEdit: parts.endEdit,
    say: parts.say,
    later: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  };
  return new BoardFind(host);
}
