/**
 * @module
 *
 * The commands that are not board edits: reads, locks and undo, which each become one
 * collaboration protocol request to a board, and the window commands the desktop shell runs.
 */
import { BLOCK_READ_ANSWER, FIND_ANSWER } from "@notorious/protocol";
import type { VaultBoards } from "@notorious/model/blocks";
import {
  FRAGMENT_FORMAT,
  FRAGMENT_VAULT_FORMAT,
  FRAGMENT_VERSION,
} from "@notorious/model/fragment";
import { type BlocksMessage, MAX_LOCK_BLOCKS } from "@notorious/protocol";
import { BOARD_EXPORT_FILES } from "./boardExportCommand.ts";
import { FIELDS } from "./boardCommandInputs.ts";
import { copyAnswer } from "./copyPlans.ts";
import { FIND_INPUT, findAnswer, type FindFilter, findSearch } from "./findPlans.ts";
import { styleAnswer } from "./stylePlans.ts";
import { blockReadRelationships } from "./graphPlans.ts";
import { detailsAnswer, MAX_DETAIL_BLOCKS } from "./detailPlans.ts";
import { readAnswer } from "./linkPlans.ts";
import {
  NOTE_READ_INPUT,
  noteReadAnswer,
  type NoteReadInput,
  notesToWork,
} from "./noteReadPlans.ts";
import type { KeyBinding } from "./keyBindings.ts";
import type { BoardRequest, RequestAnswer, RequestCommand, WindowCommand } from "./registry.ts";
import { list, object, oneOf, optional, type Schema } from "./schema.ts";

/**
 * Builds a request command from its parts, with the keys that run it when it has any.
 */
function request<Input>(
  name: string,
  title: string,
  description: string,
  effect: "read" | "write",
  input: Schema<Input>,
  build: (input: Input) => BoardRequest,
  keys: readonly KeyBinding[] = [],
  answer?: (input: Input, reply: BlocksMessage, vault: VaultBoards) => RequestAnswer,
): RequestCommand<Input> {
  return {
    kind: "request",
    name,
    title,
    description,
    effect,
    input,
    request: build,
    ...(keys.length === 0 ? {} : { keys }),
    ...(answer === undefined ? {} : { answer }),
  };
}

/**
 * `command` with the schema of what it answers an agent (ADR-0413). Its literal name is kept, so a
 * table of commands still types the union of its names.
 */
export function withOutput<Input, Name extends string>(
  output: Schema<unknown>,
  command: RequestCommand<Input> & { readonly name: Name },
): RequestCommand<Input> & { readonly name: Name } {
  return { ...command, output };
}

/**
 * The blocks a lock command names: at least one, none twice.
 */
const BLOCK_LIST = list(FIELDS.block, { max: MAX_LOCK_BLOCKS, min: 1, unique: true });

/**
 * The input of the commands that release or break locks.
 */
const LOCK_BLOCKS = object({ blocks: BLOCK_LIST });

/**
 * The input of the commands that begin and end an edit: the one block being edited.
 */
const EDIT_INPUT = object({ id: FIELDS.block });

/**
 * An input with no fields.
 */
const NOTHING = object({});

/**
 * `board.find`: the blocks and connectors of the board whose words match a query, in the order the
 * find bar steps through them (#210). The words are matched by the search index, so a match
 * follows the same rules as the bar and the vault's search; the command reads the board only to
 * put the matches in reading order and to say which sit inside a frame that hides its contents.
 */
const FIND: RequestCommand<{ query: string; types?: readonly FindFilter[] | undefined }> = {
  kind: "request",
  name: "board.find",
  title: "Find on the board",
  description: "Finds the blocks and connectors of the board whose words match `query`, as the " +
    "find bar (Ctrl+F) does, and answers `ids` in reading order: top to bottom, then left to " +
    "right by each block's top left corner, blocks whose tops are within 20 board units " +
    "counting as one row. Matching ignores case and accents, takes the last word as a start " +
    "(`budg` finds `budget`) and finds a near spelling. The query is plain text: `*`, `.`, " +
    "quotes and markup mean themselves, and it is read to 256 characters. It looks in the " +
    "text of notes, stickies, text blocks and shapes, frame names, connector labels, links' " +
    "titles and addresses, tags and images' alt text. `types` narrows it to notes, stickies, " +
    "frames, shapes, links, images or connectors. Also answers `total` (how many matched; " +
    "`ids` holds the best 1,000) and `matches`, each with its kind and `inHiddenFrame`: " +
    "true for content a frame hides on screen, which is still found. `indexing` is true while " +
    "the vault's boards are still being read, so more may match soon. Nothing on the board " +
    "changes.",
  effect: "read",
  input: FIND_INPUT,
  request: () => ({ type: "read", blocks: null }),
  search: (input) => findSearch(input),
  answer: (_input, reply, _vault, found) => findAnswer(found, reply),
  output: FIND_ANSWER,
};

/**
 * `board.note.read` (#1742, note.md section 13): a note's lines as the card shows them, with each
 * line's worked result and the note's Total while Solve is on.
 */
const NOTE_READ: RequestCommand<NoteReadInput> & { readonly name: "board.note.read" } = {
  kind: "request",
  name: "board.note.read",
  title: "Read a note",
  description: "Reads one note as a person sees it (#1742): per line its number counted from 0, " +
    "its `kind` (blank, heading, bullet, ordered, check, quote, divider or prose), its source " +
    "`text` and its `words` with no Markdown marks, a heading's `level`, and a checklist " +
    "line's `checked`. While Solve is on, a line Solve answered also has its `result` and " +
    "whether it is an `error`, and the answer holds the note's `total` when it has one, so " +
    "an agent reads `flights, 680 GBP` as the person does; with Solve off, or for a note Solve " +
    "could not work out, only the lines come, and `solve` is false. A note is read to its first " +
    "5,000 lines, and `truncated` says when it has more. `markdown` is the note as the Markdown " +
    "export writes it, its title a heading and each result after its line, the text Copy as " +
    "Markdown puts on the clipboard (#1840). Refused with missing for a block that " +
    "is not there and bad_block for a block that is no note. Nothing on the board changes.",
  effect: "read",
  input: NOTE_READ_INPUT,
  request: (input) => ({ type: "read", blocks: [input.id] }),
  works: (input, reply) => notesToWork(input, reply),
  answer: (input, reply, _vault, _found, _features, worked) =>
    noteReadAnswer(input, reply, worked?.get(input.id)),
};

/**
 * Every request command.
 */
export const REQUEST_COMMANDS: readonly RequestCommand[] = [
  FIND,
  NOTE_READ,
  BOARD_EXPORT_FILES,
  withOutput(
    BLOCK_READ_ANSWER,
    request(
      "board.block.read",
      "Read blocks",
      "Reads the blocks named, or every block and connector on the board when no ids are given. " +
        "A board link carries `target`, the id of the board it opens, and from the vault " +
        "`targetName`, `targetProject` (null at the top of the vault) and `targetState`: ok, " +
        "deleted (in Recently deleted), missing (the vault does not hold it), self (this board) or " +
        "hidden (a board outside the boards you may use, which leaves out `targetName` and " +
        "`targetProject` and says nothing of whether the vault holds it). " +
        "Read that board with its id to follow the link. Also answers `relationships`: Mermaid " +
        "flowchart text of the blocks read and every block one connector away, the frames holding " +
        "them as subgraphs, within about 8,000 tokens (frames far from them fold, as " +
        "board_graph_read folds them), and `ids`, each alias in the text with its block or " +
        "connector id. board_graph_read reads further.",
      "read",
      object({ ids: optional(list(FIELDS.block, { max: MAX_LOCK_BLOCKS, unique: true })) }),
      (input) => ({
        type: "read",
        blocks: input.ids ?? null,
        // A whole-board read carries the comment threads too (ADR-0192).
        ...(input.ids === undefined ? { comments: true } : {}),
        relationships: blockReadRelationships(input.ids ?? null),
      }),
      [],
      (_input, reply, vault) => readAnswer(reply, vault),
    ),
  ),
  request(
    "board.blocks.copy",
    "Copy blocks",
    "Copies blocks as a board fragment " +
      `({ format: "${FRAGMENT_FORMAT}", vault: ${FRAGMENT_VAULT_FORMAT}, ` +
      `version: ${FRAGMENT_VERSION}, origin, ` +
      "blocks, connectors }) to paste with board_blocks_paste, on this board or another: each " +
      "block named, everything its frames hold at any depth, and every connector whose two " +
      "ends are both copied. Nothing on the board changes. At most 5,000 blocks.",
    "read",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_LOCK_BLOCKS,
        unique: true,
        description: "The blocks to copy",
      }),
    }),
    (input) => ({ type: "read", blocks: input.ids, contents: true }),
    [],
    (input, reply) => copyAnswer(input.ids, reply),
  ),
  request(
    "board.block.info",
    "Block info",
    "Reads who made each block named and who last changed it (#227): per block its kind, place " +
      "(x, y, w, h), `parent` (the frame or group holding it), `order` (its stacking key), lock, `created` and `edited`, each `{ kind, name, at }` with the " +
      "writer (a person or an agent) and the time in milliseconds since the epoch, or null for " +
      "a block written before stamps. Also answers `kinds`, how many of the blocks are of each " +
      "kind. The server writes the stamps from the writer of each change and its own clock; no " +
      "command sets one. A reaction or a removal does not count as a change. Nothing on the " +
      "board changes.",
    "read",
    object({
      ids: list(FIELDS.block, { min: 1, max: MAX_DETAIL_BLOCKS, unique: true }),
    }),
    (input) => ({ type: "read", blocks: input.ids }),
    [],
    (input, reply) => detailsAnswer(input.ids, reply),
  ),
  request(
    "board.style.copy",
    "Copy style",
    "Reads the style a block shows (#127): its kind and every style field its kind declares, " +
      "with the kind's default where it sets none, to paste onto other blocks with " +
      "board_style_paste. Nothing on the board changes.",
    "read",
    object({ id: FIELDS.block }),
    (input) => ({ type: "read", blocks: [input.id] }),
    [],
    (input, reply) => styleAnswer(input.id, reply),
  ),
  request(
    "board.lock.acquire",
    "Hold blocks",
    "Holds blocks for a short time so only you can change them, all of them or none: a claim " +
      "kept in memory, shown as Hold, and gone when you release it or disconnect. A hold is " +
      "refused with who holds the blocks in the way. An agent's hold is a lease that ends when " +
      "it stops working. Not the same as board.block.lock, which locks blocks in place for " +
      "everyone, saved with the board.",
    "write",
    object({
      blocks: BLOCK_LIST,
      kind: optional(oneOf(["held", "editing"] as const, "held unless given")),
    }),
    (input) => ({ type: "lock", blocks: input.blocks, kind: input.kind ?? "held" }),
  ),
  request(
    "board.lock.release",
    "Let go of blocks",
    "Releases your holds on blocks (board.lock.acquire). To unlock a block locked in place, " +
      "use board.block.unlock.",
    "write",
    LOCK_BLOCKS,
    (input) => ({ type: "unlock", blocks: input.blocks }),
  ),
  request(
    "board.lock.break",
    "Break holds",
    "Breaks agents' holds on blocks (board.lock.acquire). Only a person may break a hold.",
    "write",
    LOCK_BLOCKS,
    (input) => ({ type: "break", blocks: input.blocks }),
  ),
  request(
    "board.block.edit.begin",
    "Begin editing a block",
    "Takes the editing lock on one block so nobody else changes it while you edit it, and " +
      "renews it when called again: the lock lapses 5 seconds after the last call or after " +
      "your connection closes, so a person's editor calls it every 2 seconds while the block " +
      "is open. Others see your name and color on the block. Refused with locked, naming who " +
      "is editing it, when someone else is; with locked_block when the block is locked in " +
      "place; and with missing for a block that is not there. Your own writes are never " +
      "refused by your lock. board.block.edit.end releases it.",
    "write",
    EDIT_INPUT,
    (input) => ({ type: "edit", block: input.id, phase: "begin" }),
  ),
  request(
    "board.block.edit.end",
    "End editing a block",
    "Releases your editing lock on one block (board.block.edit.begin). Answers done when you " +
      "held none. A hold taken with board.lock.acquire is not an editing lock and stays.",
    "write",
    EDIT_INPUT,
    (input) => ({ type: "edit", block: input.id, phase: "end" }),
  ),
  request(
    "board.history.undo",
    "Undo",
    "Undoes your last change to the board. Changes by others are kept.",
    "write",
    NOTHING,
    () => ({ type: "history", step: "undo" }),
    // Held down, undo goes on stepping back. Inside an editor Ctrl+Z is the editor's own.
    [{ keys: "Ctrl+Z", when: "board", repeat: true }],
  ),
  request(
    "board.history.redo",
    "Redo",
    "Makes your last undone change again.",
    "write",
    NOTHING,
    () => ({ type: "history", step: "redo" }),
    [
      { keys: "Ctrl+Shift+Z", when: "board", repeat: true },
      { keys: "Ctrl+Y", when: "board", repeat: true },
    ],
  ),
];

/**
 * Builds a window command with no input.
 */
function windowCommand(name: string, title: string, description: string): WindowCommand {
  return { kind: "window", name, title, description, effect: "write", input: NOTHING };
}

/**
 * Every window command. Dragging and resizing the window from its edges are pointer
 * gestures, not commands (docs/architecture/mcp.md).
 */
export const WINDOW_COMMANDS: readonly WindowCommand[] = [
  windowCommand("app.window.minimize", "Minimize", "Minimizes the app's window."),
  windowCommand(
    "app.window.toggle_maximize",
    "Maximize or restore",
    "Maximizes the app's window, or restores it when it is maximized.",
  ),
  windowCommand("app.window.close", "Close", "Closes the app's window."),
  windowCommand(
    "app.window.system_menu",
    "Window menu",
    "Opens the window's system menu (restore, move, size, close).",
  ),
];
