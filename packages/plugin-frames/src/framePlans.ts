/**
 * @module
 * How `board.frame.wrap` plans against a board (#74): a new frame around blocks' bounds with a
 * margin, the blocks put into it, as one change. The frame goes where the blocks were: inside the
 * frame they all share, or on the board. Blocks in different frames are refused whole, naming
 * them, as are blocks that are not there; a block locked in place, or held by someone else, is
 * refused by the board when its frame changes, so the whole change is refused by name there.
 * `board.frame.fit` plans the other way round (#179): each frame moved and resized to what it
 * holds, with the same margin, its children left where they are. Both are the frames plugin's
 * (#1544, ADR-0387); how a board's blocks and children are read for them is the core's
 * (`@notorious/commands`, `layoutBlocks.ts`), since the arranging plugin reads it too.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["ids"] --> TOP["The ones whose frame is not listed"]
 *   TOP --> SHARED{"One frame for all?"}
 *   SHARED -->|"no"| REFUSE["Refused: different frames"]
 *   SHARED -->|"yes"| ADD["add frame: bounds + margin, rounded out"]
 *   ADD --> PARENT["parent: each into the new frame"]
 * ```
 */
import {
  CommandError,
  type FitSource,
  type PlanBoard as Board,
  type WrapBlock,
} from "@notorious/commands";
import { FRAME, nextFrameName } from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import { type BoardOperation, MAX_COORDINATE } from "@notorious/protocol";

/**
 * The margin a frame made around blocks leaves on every side, in board units, as the reference
 * whiteboard's does.
 */
export const WRAP_PADDING = 40;

/**
 * What `board.frame.wrap` takes: the blocks, and optionally the new frame's id, its name and its
 * margin.
 */
export interface WrapInput {
  readonly ids: readonly string[];
  readonly id?: string | undefined;
  readonly title?: string | undefined;
  readonly padding?: number | undefined;
}

/**
 * A board as framing reads it: its blocks one at a time, whether an id is taken, and the names of
 * its frames. The board's own reading is `boardWrapSource`; the story harness gives its own.
 */
export interface WrapSource {
  block(id: string): WrapBlock | undefined;
  hasBlock(id: string): boolean;
  frameTitles(): readonly string[];
}

/**
 * `board` as framing reads it.
 */
export function boardWrapSource(board: Board): WrapSource {
  return {
    block: (id) => board.block(id),
    hasBlock: (id) => board.hasBlock(id),
    frameTitles: () =>
      [...board.blocks().values()].flatMap((block) =>
        block.kind === FRAME.kind ? [block.title] : []
      ),
  };
}

/**
 * The blocks `ids` names, each read once; refused `missing` naming the first that is not there.
 */
function listedBlocks(source: WrapSource, ids: readonly string[]): WrapBlock[] {
  return ids.map((id) => {
    const block = source.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    return block;
  });
}

/**
 * The frame every block not inside another listed block shares, or null for the board; refused
 * `invalid` when they sit in different frames, since framing them would take some out of theirs.
 */
function sharedParent(top: readonly WrapBlock[]): string | null {
  const parents = new Set(top.map((block) => block.parent));
  if (parents.size > 1) {
    throw new CommandError(
      "invalid",
      "ids: the blocks are in different frames; frame the blocks of one frame at a time",
    );
  }
  return top[0]?.parent ?? null;
}

/**
 * The box around `blocks` with `padding` on every side, rounded out to whole units; refused
 * `invalid` when it would reach past the board's edge.
 */
function paddedBounds(blocks: readonly WrapBlock[], padding: number) {
  const left = Math.floor(Math.min(...blocks.map((block) => block.x)) - padding);
  const top = Math.floor(Math.min(...blocks.map((block) => block.y)) - padding);
  const right = Math.ceil(Math.max(...blocks.map((block) => block.x + block.w)) + padding);
  const bottom = Math.ceil(Math.max(...blocks.map((block) => block.y + block.h)) + padding);
  if (![left, top, right, bottom].every((side) => Math.abs(side) <= MAX_COORDINATE)) {
    throw new CommandError(
      "invalid",
      "ids: a frame around these blocks would pass the board's edge",
    );
  }
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}

/**
 * The edits that frame `input.ids` (#74): a frame around their bounds plus the margin, named
 * "Frame N" unless a name is given, inside the frame they share, then every listed block whose
 * frame is not listed put into it. Refused when a block is missing, the blocks sit in different
 * frames, or the id given is taken.
 */
export function planWrap(input: WrapInput, source: WrapSource): BoardOperation[] {
  const blocks = listedBlocks(source, input.ids);
  const listed = new Set(input.ids);
  // A block inside another listed block goes with it; only the outermost change frame.
  const top = blocks.filter((block) => block.parent === null || !listed.has(block.parent));
  const parent = sharedParent(top);
  const id = input.id ?? newCopyId("b", (taken) => source.hasBlock(taken));
  if (source.hasBlock(id)) throw new CommandError("exists", `id: block ${id} exists`);
  const box = paddedBounds(blocks, input.padding ?? WRAP_PADDING);
  // A new frame is named one more than the highest "Frame N" on the board, as the tool names it.
  const title = input.title ?? nextFrameName(source.frameTitles());
  return [
    {
      action: "add",
      block: { id, kind: FRAME.kind, ...box, title, ...(parent === null ? {} : { parent }) },
    },
    ...top.map((block): BoardOperation => ({ action: "parent", id: block.id, parent: id })),
  ];
}

/**
 * The edits that fit each frame of `ids` to what it holds (#179, #54): its direct children's
 * bounds with `padding` on every side, rounded out to whole units, as one change. The children
 * stay where they are. A frame holding nothing, or already that size, is left as it is. Refused
 * whole with `missing` for a block that is not there and `bad_block` for one that is no frame.
 */
export function planFit(
  ids: readonly string[],
  source: FitSource,
  padding: number = WRAP_PADDING,
): BoardOperation[] {
  const frames = ids.map((id) => {
    const block = source.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    if (block.kind !== FRAME.kind) throw new CommandError("bad_block", `ids: ${id} is not a frame`);
    return block;
  });
  return frames.flatMap((frame): BoardOperation[] => {
    const held = source.childrenOf(frame.id).flatMap((id) => {
      const child = source.block(id);
      return child === undefined ? [] : [child];
    });
    if (held.length === 0) return [];
    const box = paddedBounds(held, padding);
    const edits: BoardOperation[] = [];
    if (box.x !== frame.x || box.y !== frame.y) {
      edits.push({ action: "move", id: frame.id, x: box.x, y: box.y });
    }
    if (box.w !== frame.w || box.h !== frame.h) {
      edits.push({ action: "resize", id: frame.id, w: box.w, h: box.h });
    }
    return edits;
  });
}
