/**
 * @module
 * What a drop asks of the board's blocks (#1109, ADR-0283): one block by id, the frames, what a
 * frame holds at any depth, and the blocks meeting a box. The scene answers each from its own
 * indexes (its map of blocks, its map of what each frame holds and its spatial index), so a drop
 * of any number of frames reads the frames and the blocks near them, never a copy of every block.
 * A plain list of blocks answers the same questions by one pass each, which is how the edits are
 * tested and how a caller without a scene asks.
 */
import type { Rect, SceneBlock } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";

/**
 * The questions a drop asks of the blocks.
 */
export interface BlockLookup {
  /**
   * The block with this id, or undefined.
   */
  block(id: string): SceneBlock | undefined;
  /**
   * The blocks that can hold others, in the order the board lists its blocks.
   */
  frames(): readonly SceneBlock[];
  /**
   * The ids of everything the frame holds, at any depth, never the frame itself; a loop in the
   * frames is walked once.
   */
  held(id: string): ReadonlySet<string>;
  /**
   * The blocks whose boxes meet `area`, edges included, in no set order.
   */
  meeting(area: Rect): readonly SceneBlock[];
  /**
   * Where the board lists the block, when it can say: calls made for several blocks are then made
   * in the board's order. A lookup that cannot say leaves them in the order it found them.
   */
  place?(id: string): number;
}

/**
 * Blocks as a list or as a lookup.
 */
export type BlockSource = readonly SceneBlock[] | BlockLookup;

/**
 * Whether a block holds other blocks: a frame. Read from its kind's definition.
 */
export function holdsBlocks(block: SceneBlock): boolean {
  return blockDefinition(block.kind)?.canContain === true;
}

/**
 * Whether the box of `block` meets `area`, edges included; a box with a negative side is read
 * from its other edge, and one with a side that is no number meets nothing.
 */
export function boxMeets(block: SceneBlock, area: Rect): boolean {
  const left = Math.min(block.x, block.x + block.w);
  const right = Math.max(block.x, block.x + block.w);
  const top = Math.min(block.y, block.y + block.h);
  const bottom = Math.max(block.y, block.y + block.h);
  return left <= area.x + area.w && area.x <= right && top <= area.y + area.h && area.y <= bottom;
}

/**
 * A lookup over a list of blocks. Each question is worked out from the list the first time it is
 * asked and kept.
 */
export function lookupOf(blocks: readonly SceneBlock[]): BlockLookup {
  // What each question needs, built the first time it is asked.
  let byId: Map<string, SceneBlock> | null = null;
  let children: Map<string, string[]> | null = null;
  let frames: SceneBlock[] | null = null;
  let places: Map<string, number> | null = null;
  const blockOf = (id: string) => (byId ??= new Map(blocks.map((one) => [one.id, one]))).get(id);
  const childrenOf = () => {
    if (children !== null) return children;
    children = new Map();
    for (const block of blocks) {
      if (block.parent === null) continue;
      const listed = children.get(block.parent);
      if (listed === undefined) children.set(block.parent, [block.id]);
      else listed.push(block.id);
    }
    return children;
  };
  // Each question answered from the list.
  return {
    block: blockOf,
    frames: () => (frames ??= blocks.filter(holdsBlocks)),
    held: (id) => {
      const found = new Set<string>();
      const queue = [...childrenOf().get(id) ?? []];
      for (let at = 0; at < queue.length; at++) {
        const child = queue[at] ?? "";
        if (found.has(child) || child === id) continue;
        found.add(child);
        queue.push(...childrenOf().get(child) ?? []);
      }
      return found;
    },
    meeting: (area) => blocks.filter((block) => boxMeets(block, area)),
    place: (id) => {
      if (places === null) {
        places = new Map();
        for (const [at, block] of blocks.entries()) {
          if (!places.has(block.id)) places.set(block.id, at);
        }
      }
      return places.get(id) ?? Infinity;
    },
  };
}

/**
 * The lookup a list of blocks or a lookup stands for.
 */
export function lookupFrom(source: BlockSource): BlockLookup {
  return "block" in source ? source : lookupOf(source);
}

/**
 * What a scene answers for a drop: the questions of `BlockLookup`, by the names the scene gives
 * them.
 */
export interface LookupScene {
  block(id: string): SceneBlock | undefined;
  frames(): SceneBlock[];
  held(id: string): Set<string>;
  blocksMeeting(area: Rect): SceneBlock[];
}

/**
 * The lookup a scene answers from its indexes (#1109): no copy of the board's blocks is made. With
 * no scene, there are no blocks.
 */
export function sceneLookup(scene: LookupScene | null): BlockLookup {
  if (scene === null) return lookupOf([]);
  return {
    block: (id) => scene.block(id),
    frames: () => scene.frames(),
    held: (id) => scene.held(id),
    meeting: (area) => scene.blocksMeeting(area),
  };
}
