/**
 * @module
 * What an agent reads about `board_batch`: what one batch is, and the two limits it has.
 */
import { MAX_POINTER_GRANTS } from "@notorious/protocol/contentPointer";

/**
 * The description of the batch tool, as `tools/list` gives it.
 */
export const BATCH_DESCRIPTION =
  "Runs several edit commands, in order, as one change: all of them or none. " +
  "Each entry names a command (such as board.block.move) and its input. A batch carries " +
  "up to 30,000 commands and makes up to 30,000 edits, so moving or resizing each of " +
  "10,000 blocks is one change and one undo step. One batch may name at most " +
  `${MAX_POINTER_GRANTS} different pictures or files (the same one named again counts ` +
  "once); a batch naming more is refused whole, so place more pictures in more than one call.";
