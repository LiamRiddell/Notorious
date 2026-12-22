/**
 * @module
 * What Select contents selects (#54): the blocks the selected frames hold directly, not what their
 * frames hold in turn, leaving out blocks locked in place and blocks a frame hides, as Select all
 * does (#136, #128), and blocks already selected for themselves. Read in one pass over the board's blocks.
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { SceneBlock } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";

/**
 * The blocks the frames of `selection` hold directly and may be selected, in the board's order;
 * none when no selected block is a frame or the frames hold nothing.
 */
export function frameContents(
  selection: readonly string[],
  blocks: Iterable<SceneBlock>,
  block: (id: string) => SceneBlock | undefined,
  concealed: (id: string) => boolean = () => false,
): string[] {
  const frames = new Set(
    // A frame holds what sits in it; a group holds its members (#1794).
    selection.filter((id) => {
      const definition = blockDefinition(block(id)?.kind ?? "");
      return definition?.canContain === true || definition?.fields.members === true;
    }),
  );
  if (frames.size === 0) return [];
  const chosen = new Set(selection);
  const held: string[] = [];
  for (const each of blocks) {
    if (each.parent === null || !frames.has(each.parent)) continue;
    if (each.locked || chosen.has(each.id) || concealed(each.id)) continue;
    held.push(each.id);
  }
  return held;
}

/**
 * What Select contents reads and does: the selection, the board's blocks, select and say.
 */
export interface ContentsHost {
  readonly selection: readonly string[];
  blocks(): Iterable<SceneBlock>;
  block(id: string): SceneBlock | undefined;
  select(ids: readonly string[]): void;
  say(message: BoardMessage): void;
  /**
   * Whether a frame hides the block (#128); none is hidden when left out.
   */
  concealed?(id: string): boolean;
}

/**
 * What a frame holding nothing that may be selected says.
 */
export const NOTHING_INSIDE = "Nothing in the frame to select";

/**
 * Selects what the selected frames hold directly; says so and keeps the selection when they hold
 * nothing that may be selected.
 */
export function selectContents(host: ContentsHost): void {
  const held = frameContents(
    host.selection,
    host.blocks(),
    (id) => host.block(id),
    (id) => host.concealed?.(id) === true,
  );
  if (held.length === 0) {
    host.say(failure(NOTHING_INSIDE));
    return;
  }
  host.select(held);
}
