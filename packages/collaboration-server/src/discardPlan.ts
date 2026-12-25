/**
 * @module
 * What a discard plan is (ADR-0055): the commands to run, the further run, and what was put back,
 * kept and left out. Split from `threadDiscard.ts`, which works the plan out.
 */
import { type CommandCall } from "@notorious/protocol";

/**
 * How to take a thread's work back off one board.
 */
export interface DiscardPlan {
  /**
   * The commands to run, in order, as one change.
   */
  readonly calls: readonly CommandCall[];
  /**
   * The commands to run once `calls` ran, as a further change: the tags of the blocks `calls`
   * adds back, which a tag is put on only once the block is there, then those blocks' locks, then
   * the locks of the blocks `calls` unlocked to change them. Empty when none of these is needed.
   */
  readonly afterwards: readonly CommandCall[];
  /**
   * How many of the board's changes belong to the thread.
   */
  readonly changes: number;
  /**
   * How many blocks, connectors, tags and layers the plan puts back.
   */
  readonly restored: number;
  /**
   * How many of the `restored` are connectors, the rest being blocks.
   */
  readonly connectorsRestored: number;
  /**
   * How many blocks and connectors the thread changed that stay as they are, because another
   * writer changed them since or what they were is gone.
   */
  readonly kept: number;
  /**
   * The names of the tags blocks added back carried that they come back without, because the
   * board no longer has them, in name order.
   */
  readonly tagsLeftOut: readonly string[];
  /**
   * The names of the layers blocks added back were on that they come back without, on Default,
   * because the board no longer has them or they are locked, in name order.
   */
  readonly layersLeftOut: readonly string[];
  /**
   * How many reactions of other people on the blocks added back are not put back (#894,
   * ADR-0184), counting each reactor under each emoji, or all of them past
   * MAX_RESTORED_REACTIONS. A reaction is its reactor's own, so only the reactions of the one who
   * discards go back, as that person's.
   */
  readonly reactionsLeftOut: number;
  /**
   * The names of the picture files the commands put back on the board, each once, in name order:
   * what the core asks the vault about before it runs them (#4352).
   */
  readonly pictures: readonly string[];
  /**
   * The blocks whose picture stays away because the vault doesn't have its file (#4352): how many,
   * and the first MAX_LEFT_OUT_PICTURES of their ids, in id order.
   */
  readonly picturesLeftOut: { readonly count: number; readonly blocks: readonly string[] };
}

/**
 * The most reactions of the person who discards a plan puts back, so a thread that removed
 * thousands of reacted blocks still fits the calls a plan may hold. The rest are counted among
 * those left out.
 */
export const MAX_RESTORED_REACTIONS = 1_000;

/**
 * A plan of `planChangesBy`: the commands, and the groups of the chosen changes that the plan
 * takes back whole (ADR-0404 section 5), so a command that wrote a content document with its
 * board half has its content stepped back with the board.
 */
export interface ChangesByPlan extends DiscardPlan {
  readonly groups: readonly string[];
}
