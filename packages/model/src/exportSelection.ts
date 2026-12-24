/**
 * @module
 * A selection scope for the text exports (#2612): the part of a board that Markdown and CSV write
 * when the person exports only the blocks selected. The selection is the blocks named and what
 * their frames hold at any depth; a connector is kept when it joins two blocks of the selection
 * (or one and a free end), a comment thread when its block, or its connector, is kept, and the
 * board's own tags and layers stay, since they only name the blocks they are on. The whole board's
 * blocks go along as `holders`, so a card still says which frame it sits in (#3984). Nothing here
 * reads text from a block, so the writers' own escaping and caps apply as they do to a whole board.
 *
 * ```mermaid
 * flowchart LR
 *   NAMED["Block ids named"] --> HELD["Plus what their frames hold"]
 *   HELD --> BLOCKS["Blocks kept"]
 *   BLOCKS --> LINES["Connectors between kept blocks"]
 *   BLOCKS --> THREADS["Threads on kept blocks or lines"]
 * ```
 */
import type { Block } from "./blocks/block.ts";
import type { ExportBoard } from "./exportFiles.ts";

/**
 * The ids among `ids` that name no block of `board`, in the order given and each once. A
 * prototype name is an id like any other here: ids are looked up in a `Map`, never on an object.
 */
export function blocksOffBoard(board: ExportBoard, ids: readonly string[]): string[] {
  const known = new Set(board.blocks.map((block) => block.id));
  return [...new Set(ids)].filter((id) => !known.has(id));
}

/**
 * Whether `block` is one of `chosen`, or has a frame above it, at any depth, that is. A loop of
 * parents (a damaged board) is walked once. Every block walked past takes the answer, kept in
 * `known`, so a chain of frames is walked once in all rather than once for each block in it.
 */
function isHeld(
  block: Block,
  chosen: ReadonlySet<string>,
  byId: ReadonlyMap<string, Block>,
  known: Map<string, boolean>,
): boolean {
  const walked: string[] = [];
  const onWalk = new Set<string>();
  let answer = false;
  for (let at: Block | undefined = block; at !== undefined && !onWalk.has(at.id);) {
    const cached = known.get(at.id);
    if (cached !== undefined) {
      answer = cached;
      break;
    }
    if (chosen.has(at.id)) {
      answer = true;
      break;
    }
    walked.push(at.id);
    onWalk.add(at.id);
    at = at.parent === null ? undefined : byId.get(at.parent);
  }
  for (const id of walked) known.set(id, answer);
  return answer;
}

/**
 * `board` with only the blocks named and what their frames hold, and the whole board's blocks as
 * its `holders`. Ids that name no block are ignored here: `blocksOffBoard` is how a caller refuses
 * them by name first.
 */
export function selectedForExport(board: ExportBoard, ids: readonly string[]): ExportBoard {
  const chosen = new Set(ids);
  const byId = new Map(board.blocks.map((block) => [block.id, block]));
  const known = new Map<string, boolean>();
  const blocks = board.blocks.filter((block) => isHeld(block, chosen, byId, known));
  const kept = new Set(blocks.map((block) => block.id));
  const attached = (end: unknown): end is string => typeof end === "string";
  const connectors = board.connectors.filter((connector) => {
    const ends = [connector.from, connector.to].filter(attached);
    return ends.length > 0 && ends.every((end) => kept.has(end));
  });
  const lines = new Set(connectors.map((connector) => connector.id));
  const comments = board.comments?.filter((thread) =>
    (thread.anchor.type === "block" && kept.has(thread.anchor.block)) ||
    (thread.anchor.type === "connector" && lines.has(thread.anchor.connector))
  );
  return {
    ...board,
    blocks,
    holders: board.holders ?? byId,
    connectors,
    ...(comments === undefined ? {} : { comments }),
  };
}
