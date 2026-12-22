/**
 * @module
 *
 * The lock, start view, background, link, rotation and removal edit commands.
 */
import {
  BOARD_BACKGROUND_NAME,
  BOARD_BACKGROUND_NAMES,
  type BoardOperation,
  HREF,
  ROTATION,
} from "@notorious/protocol";
import { boardReconnectSource, planReconnect } from "./reconnectPlans.ts";
import { boardRemovalSource, planRemoval } from "./removalPlans.ts";
import { type EditCommand } from "./registry.ts";
import { planClearStartView, planStartView } from "./startViewPlans.ts";
import { planBackground } from "./backgroundPlans.ts";
import { MAX_RESTACKED, planRestack } from "./restackPlans.ts";
import { FRAME_ORDER } from "./frameOrderField.ts";
import { boolean, list, nullable, object, optional } from "./schema.ts";
import {
  blankOrMissing,
  edit,
  FIELDS,
  LINKED_IDS,
  linkEdits,
  LOCK_IDS,
  lockEdits,
  NOT_A_HOLD,
  ORIGINAL_SIZE_IDS,
  originalSizeEdits,
  ROTATED_IDS,
  rotateEdits,
} from "./boardCommandInputs.ts";

/**
 * The lock, start view, background, link, rotation and removal edit commands.
 */
export const EDIT_SCENE_COMMANDS = [
  edit(
    "board.block.lock",
    "Lock blocks",
    "Locks blocks in place for everyone, saved with the board, until anyone unlocks them: a " +
      "locked block refuses every move, resize, edit, style, arrange and removal with " +
      "locked_block naming who locked it, while connectors may still be drawn to it and it may " +
      "be copied (the copy is unlocked). Locking a frame locks the frame alone. An id may " +
      "name a connector instead of a block: a locked connector keeps its ends, bends, labels, " +
      "line style, stacking and existence, and the blocks at its ends cannot be removed while " +
      "it is attached; locking a block does not lock the lines at its ends. A line drawn in the " +
      "same command cannot be named yet, so lock it with a later command. A block already " +
      `locked is left as it is; when nothing changes the answer's seq is null. ${NOT_A_HOLD}`,
    LOCK_IDS,
    (input, board) => lockEdits(board, input.ids, true),
  ),
  edit(
    "board.block.unlock",
    "Unlock blocks",
    "Unlocks blocks and connectors (named by id) locked in place with board.block.lock, as one " +
      "change. Anyone may unlock a " +
      "block, except that an agent cannot unlock one a person locked (not_allowed, naming the " +
      "person). A block already unlocked is left as it is; when nothing changes the answer's " +
      `seq is null. ${NOT_A_HOLD}`,
    LOCK_IDS,
    (input, board) => lockEdits(board, input.ids, false),
  ),
  edit(
    "board.startview.set",
    "Set start view",
    "Sets the board's start view: the rectangle anyone opening the board for the first time on " +
      "a device sees, fitted to their window. Without rect, the bounds of every block on the " +
      "board (refused with missing on an empty board). Saved with the board and undoable; a " +
      "start view equal to the one set already changes nothing and the answer's seq is null.",
    object({
      rect: optional(object({
        x: FIELDS.coordinate,
        y: FIELDS.coordinate,
        w: FIELDS.size,
        h: FIELDS.size,
      })),
    }),
    (input, board) => planStartView(input.rect, board),
  ),
  edit(
    "board.startview.clear",
    "Clear start view",
    "Clears the board's start view, so a first visit fits every block again. Undoable; a " +
      "board with no start view changes nothing and the answer's seq is null.",
    object({}),
    (_input, board) => planClearStartView(board),
  ),
  edit(
    "board.background.set",
    "Set background color",
    "Sets the board's background color to one of eleven named backgrounds (" +
      `${BOARD_BACKGROUND_NAMES.join(", ")}), each with a light and a dark value so the same ` +
      "board reads in both themes, or clears it with null so the board is drawn on the theme's own " +
      "ground. It sets the canvas ground, the grid dots, the ink of text drawn straight on the " +
      "board and the ground an exported image is painted on; it is left out of every other " +
      "export. Saved with the board, shown to everyone on it and undoable; the background " +
      "already set changes nothing and the answer's seq is null.",
    object({ name: nullable(BOARD_BACKGROUND_NAME) }),
    (input, board) => planBackground(input.name, board),
  ),
  edit(
    "board.block.unlock_all",
    "Unlock all",
    "Unlocks every block and connector locked in place on the board, as one change and one undo " +
      "step. An " +
      "agent is refused with not_allowed when a person locked any of them; it unlocks them by " +
      "name with board.block.unlock instead. When nothing is locked the answer's seq is null.",
    object({}),
    // Every block the board lists as locked is one edit; none is read twice.
    (_, board) => [
      ...board.lockedBlocks().map((id): BoardOperation => ({ action: "lock", id, locked: false })),
      ...board.lockedConnectors().map((id): BoardOperation => ({
        action: "lock",
        id,
        locked: false,
        item: "connector",
      })),
    ],
  ),
  edit(
    "board.block.link",
    "Link blocks",
    "Links blocks to a web page (https or http), an email address (mailto) or blocks of a board " +
      "(a block link, notorious://boards/{board}/blocks/{ids}), at most 2,048 characters, as " +
      "one change (#226). The address is kept in its normal form, a web address's host in ASCII. " +
      "null or blank text takes the link away. javascript:, data:, file: and other schemes, " +
      "names and passwords in the address and hidden characters are refused with invalid. A " +
      "block locked in place is refused. A block already linked so is left as it is.",
    object({ ids: LINKED_IDS, href: nullable(HREF) }),
    (input, board) => linkEdits(board, input.ids, input.href),
  ),
  edit(
    "board.block.rotate",
    "Rotate blocks",
    "Turns blocks to an angle in degrees, clockwise about each block's center, as one change: " +
      "a block keeps its place and size, and its angle is stored from -180 (left out) to 180, so " +
      "540 reads 180 and 0 turns it back. Shapes and text blocks turn; a note, a sticky, a board " +
      "link or a frame is refused with bad_block naming it. A block already at that angle is " +
      "left as it is; when nothing changes the answer's seq is null.",
    object({ ids: ROTATED_IDS, rotation: ROTATION }),
    (input, board) => rotateEdits(board, input.ids, input.rotation),
  ),
  edit(
    "board.block.original_size",
    "Scale to original size",
    "Sets blocks back to their kind's original size, each about its middle, as one change and " +
      "one undo step: a note or a board link to a new one's size (a note still grows to fit its " +
      "content), a sticky to its S size, a shape to its default. A frame and a text block have " +
      "no original size and are left out; when no block named has one, it is refused with " +
      "bad_block naming the kind. A block already its original size is left as it is; when " +
      "nothing changes the answer's seq is null.",
    object({ ids: ORIGINAL_SIZE_IDS }),
    (input, board) => originalSizeEdits(board, input.ids),
  ),
  edit(
    "board.block.restack",
    "Restack blocks at exact keys",
    "Puts blocks and connectors back at the exact stacking keys they had (`z`), and frames at " +
      "the exact place they had in the order of frames (`frameOrder`), as one change and one " +
      "undo step: what taking an agent's work back uses to put the stacking order back as it " +
      "was. A key is the text a read gives as `z`; null takes the key away, so the item stacks " +
      "below every keyed one; a field left out is left as it is. Use board.block.arrange to " +
      "bring items to the front or the back. An item already at its key is left as it is; when " +
      "nothing changes the answer's seq is null. Refused whole with missing for an item that is " +
      `not on the board and too_large for more than ${MAX_RESTACKED} items. ${NOT_A_HOLD}`,
    object({
      blocks: optional(list(
        object({
          id: FIELDS.block,
          z: optional(nullable(FIELDS.z)),
          frameOrder: optional(nullable(FRAME_ORDER)),
        }),
        { max: MAX_RESTACKED, description: "The blocks and the keys they go to" },
      )),
      connectors: optional(list(
        object({ id: FIELDS.connector, z: nullable(FIELDS.z) }),
        { max: MAX_RESTACKED, description: "The connectors and the keys they go to" },
      )),
    }),
    (input, board) => planRestack(input, board),
  ),
  edit(
    "board.block.reparent",
    "Put a block in a frame",
    "Puts a block inside a frame, or takes it out of its frame when the parent is null.",
    object({ id: FIELDS.block, parent: nullable(FIELDS.block) }),
    (input) => [{ action: "parent", id: input.id, parent: input.parent }],
  ),
  edit(
    "board.block.remove",
    "Remove a block",
    "Removes a block and the connectors that touch it, as one change and one undo step. " +
      "Without contents, what a frame holds stays where it is and goes to the frame around it, " +
      "or to the board. With contents true, what it holds at any depth goes too, with every " +
      "connector touching those blocks, except a block locked in place, which stays where it " +
      "is with what it holds; the whole removal is refused with locked when someone else holds " +
      "one of them. With onlyIfBlank, removes it only while its title and text hold nothing " +
      "but spaces, line breaks and characters that draw nothing, and otherwise changes " +
      "nothing: what an edit leaving a text block empty sends. With reconnect true, the flow " +
      "runs on around it: each block with a connector to it is joined to each block it has a " +
      "connector to, by a new connector drawn as the one that arrived, unless the two are " +
      "joined already; free ends and blocks the removal also takes join nothing, and more " +
      "than 1,000 new connectors is refused with invalid.",
    object({
      id: FIELDS.block,
      onlyIfBlank: optional(boolean("True to remove the block only while it holds no text")),
      contents: optional(
        boolean("True to remove what a frame holds with it; false when left out"),
      ),
      reconnect: optional(
        boolean("True to join what fed the block to what it fed; false when left out"),
      ),
    }),
    (input, board) => {
      if (input.onlyIfBlank === true && !blankOrMissing(board, input.id)) return [];
      const removal = planRemoval(boardRemovalSource(board), input.id, input.contents === true);
      if (input.reconnect !== true) return removal;
      // The new connectors go first, so each joins two blocks that are still there.
      const removed = new Set(removal.flatMap((each) => each.action === "remove" ? [each.id] : []));
      return [...planReconnect(boardReconnectSource(board), input.id, removed), ...removal];
    },
  ),
] as const satisfies readonly EditCommand[];
