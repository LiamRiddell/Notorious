/**
 * @module
 * A frame's place in the board's order of frames as a command takes it (#139, ADR-0205): a
 * stacking key, which `board.block.add` takes as `frameOrder`. The key is board data every process
 * keeps whatever the frames plugin's switch, so the field is the core's; the commands that reorder
 * frames are the frames plugin's (#1544, ADR-0387).
 */
import { MAX_STACK_KEY, STACK_KEY_PATTERN, STACK_KEY_RULE } from "@notorious/protocol";
import { text } from "./schema.ts";

/**
 * A frame's place in the order of frames, as a command takes it.
 */
export const FRAME_ORDER = text({
  max: MAX_STACK_KEY,
  pattern: STACK_KEY_PATTERN,
  description: `A frame's place in the order of frames: ${STACK_KEY_RULE}, compared as plain ` +
    "text; frames without one come after every frame with one, in reading order",
});
