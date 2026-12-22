/**
 * @module
 *
 * The block adding, text and collapse view commands.
 */
import {
  TEXT_LIST_INPUT,
  TEXT_LIST_KEYS,
  TEXT_MARKDOWN_INPUT,
  TEXT_MARKDOWN_KEYS,
} from "./textListInputs.ts";
import type { ViewCommand } from "./registry.ts";
import {
  ADD_BLOCK_INPUT,
  DUPLICATE_INPUT,
  duplicateKeys,
  FONT_SIZE_STEP_INPUT,
  fontSizeKeys,
  NOTHING,
  SHOWN_INPUT,
  TEXT_COLOR_INPUT,
  TEXT_FORMAT_INPUT,
  textFormatKeys,
  view,
} from "./viewCommandInputs.ts";

/**
 * The block adding, text and collapse view commands.
 */
export const VIEW_TEXT_COMMANDS = [
  view(
    "app.board.add",
    "Add a block",
    "Adds a block of `kind` with its middle at `at`, in board units, or the middle of the view, " +
      "in the style its add tool's choice gives, as a block dragged from the tool rail onto the " +
      "board is added (#534), then selects it and opens it for typing as an added block is.",
    ADD_BLOCK_INPUT,
  ),
  view(
    "app.board.paste_in_place",
    "Paste in place",
    "Pastes a copy of blocks from the system clipboard where they were copied, on this board or " +
      "another, with board.blocks.paste and no `at`: into the one frame selected when the copy's " +
      "middle is inside it, else the frame under its middle; the pasted blocks are selected and " +
      "shown.",
    NOTHING,
    [{ keys: "Ctrl+Shift+V", when: "board", native: true }],
  ),
  view(
    "app.selection.duplicate",
    "Duplicate",
    "Copies the selection beside it with board.block.duplicate and selects the copies: to the " +
      "right, or the first free side, or the way an arrow says; again after moving the copies, " +
      "as far again.",
    DUPLICATE_INPUT,
    duplicateKeys(),
  ),
  view(
    "app.selection.font_size",
    "Step the type size",
    "Sets the type size of every selected block that takes one to the next size up or down " +
      "(10, 12, 14, 18, 24, 36, 48, 64, 80, 144 and 288) with board.block.style, as one change; " +
      "a selection of mixed or Auto sizes steps from 14.",
    FONT_SIZE_STEP_INPUT,
    fontSizeKeys(),
  ),
  view(
    "app.text.format",
    "Bold, italic, underline or strikethrough",
    "Turns a mark on or off with board.text.format, as one change: while a sticky, a text block " +
      "or a shape is edited, over the selected text, on unless it is on all through it, or at the " +
      "caret for the text typed next; with blocks selected, over the whole text of each sticky, " +
      "text block and shape, on unless every one is marked all through, others and locked ones " +
      "left out. In a note being edited, bold, italic and strike write their Markdown as " +
      "app.text.markdown does, and underline, which Markdown has none of, does nothing.",
    TEXT_FORMAT_INPUT,
    textFormatKeys(),
  ),
  view(
    "app.text.color",
    "Text color or highlight",
    "Sets the text's color, or its highlight, to a palette color's name or #rrggbb with " +
      "board.text.format, or takes it away with null, as one change: while a text block or a " +
      "shape is edited, over the selected text, or at the caret for the text typed next, one " +
      "step of the edit's undo; with blocks selected and no edit, over the whole text of each " +
      "text block and shape with board.blocks.format, others and locked ones left out. A " +
      "sticky and a note take neither, so there it does nothing. A value that is no color is " +
      "refused.",
    TEXT_COLOR_INPUT,
  ),
  view(
    "app.text.list",
    "Bulleted, numbered or checklist",
    "Makes the lines the selection touches in the text block being edited bulleted, numbered or " +
      "checklist items with board.text.list, or plain lines again when every one is such an item " +
      "already, as one change; a checklist line already done stays done. In a note being edited, " +
      "it writes the lines' Markdown markers (`- `, `1. `, `- [ ] `) as app.text.markdown does; " +
      "in a sticky or a shape it does nothing.",
    TEXT_LIST_INPUT,
    TEXT_LIST_KEYS,
  ),
  view(
    "app.text.markdown",
    "Markdown in a note",
    "Writes Markdown into the text of the note being edited, as typing it would, one step of " +
      "the edit's undo: bold, italic, strike and code wrap the selection in **, *, ~~ or " +
      "backticks, or take them away when they are there (at a caret, a pair to type into); link " +
      "writes the text in square brackets and its address in round brackets, the address " +
      "selected; heading1 to heading3 and paragraph set the # prefix of the lines the selection " +
      "touches; bullet, ordered and check start those lines with a dash, a number or a task box " +
      "(`- [ ] `), and quote with `> `, or make them plain lines again when every one is such " +
      "an item; divider puts a `---` line under the line the caret is on. In any other field it " +
      "does nothing.",
    TEXT_MARKDOWN_INPUT,
    TEXT_MARKDOWN_KEYS,
  ),
  view(
    "app.text.link",
    "Add or edit link",
    "Opens the link field under the selected text of the sticky or text block being edited, or " +
      "under the link the caret is in, filled with its address: Enter sets the link with " +
      "board.text.format (a web or mail address only), an empty field takes it away, Escape " +
      "leaves it as it was. With nothing selected and no link there, the address is typed at " +
      "the caret, linked.",
    NOTHING,
    [{ keys: "Ctrl+K", when: "editing" }],
  ),
  view(
    "app.text.paste_plain",
    "Paste as plain text",
    "Pastes the clipboard's plain text into the field being edited, with no formatting of its " +
      "own, as one change: line breaks as line feeds, joined with spaces in a one line field and " +
      "cut to fit there, and refused whole with a note when the field cannot hold it. Ctrl+V " +
      "keeps the bold, italic, underline, strikethrough, links and lists the field takes.",
    NOTHING,
    [{ keys: "Ctrl+Shift+V", when: "editing", native: true }],
  ),
  view(
    "app.selection.lock",
    "Lock or unlock",
    "Locks the selected blocks in place with board.block.lock, or unlocks them with " +
      "board.block.unlock when every one is locked; a selection of locked and unlocked blocks " +
      "locks the rest. One change and one undo step.",
    NOTHING,
    [{ keys: "Ctrl+Shift+L", when: "selection" }],
  ),
  view(
    "app.activity.toggle",
    "Show or hide the Activity panel",
    "Opens the board's side panel on Activity (who changed what, and each agent's thread with " +
      "Accept and Discard), or closes it when it is already showing. Opening it closes History.",
    SHOWN_INPUT,
  ),
  view(
    "app.selection.toggle_collapse",
    "Collapse or expand",
    "Folds the selected blocks down to their title row with board.block.collapse, or unfolds " +
      "them with board.block.expand when every one is folded already, as one change and one " +
      "undo step. A selection of folded and open blocks folds the rest. A block locked in " +
      "place refuses the change and says so.",
    NOTHING,
    [{ keys: "Alt+C", when: "selection" }],
  ),
  view(
    "app.selection.collapse",
    "Collapse",
    "Folds the selected blocks down to their title row with board.block.collapse, as one " +
      "change and one undo step; blocks already folded are left as they are.",
    NOTHING,
  ),
  view(
    "app.selection.expand",
    "Expand",
    "Unfolds the selected blocks to the size they had with board.block.expand, as one change " +
      "and one undo step; blocks already open are left as they are.",
    NOTHING,
  ),
  view(
    "app.selection.contents",
    "Select contents",
    "Selects what the selected frames hold directly, not what their frames hold in turn, " +
      "leaving out blocks locked in place; says so when they hold nothing.",
    NOTHING,
    [],
  ),
  view(
    "app.region.next",
    "Next region",
    "Moves the keyboard to the next part of the window: the title bar, the tool rail, who is here, " +
      "the board, then the canvas controls, and round again (#186).",
    NOTHING,
    [{ keys: "F6", when: "board" }],
  ),
  view(
    "app.region.previous",
    "Previous region",
    "Moves the keyboard to the part of the window before the one it is in (#186).",
    NOTHING,
    [{ keys: "Shift+F6", when: "board" }],
  ),
] as const satisfies readonly ViewCommand[];
