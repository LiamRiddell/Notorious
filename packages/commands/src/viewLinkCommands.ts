/**
 * @module
 *
 * The board link, embed and link following view commands.
 */
import type { ViewCommand } from "./registry.ts";
import {
  COPY_LINK_INPUT,
  EYEDROPPER_INPUT,
  GO_TO_INPUT,
  LINK_BLOCK_INPUT,
  LINK_FOLLOW_INPUT,
  LINK_NAME_INPUT,
  LINK_PLACE_INPUT,
  NOTHING,
  view,
} from "./viewCommandInputs.ts";

/**
 * The board link, embed and link following view commands.
 */
export const VIEW_LINK_COMMANDS = [
  view(
    "app.board.back",
    "Go back",
    "Goes back along the links followed (#1253): to the board and the view that a board link or " +
      "a block link was followed from, across several hops, with the block the link was on " +
      "selected. A board deleted meanwhile is skipped. Only after a link was followed.",
    NOTHING,
    // With a selection, Alt+Up duplicates upwards (ADR-0061); with none, it goes back. Alt+
    // Backspace goes back with a selection too, as after a block link selects the blocks it names.
    [{ keys: "Alt+ArrowUp", when: "canvas" }, { keys: "Alt+Backspace", when: "board" }],
  ),
  view(
    "app.selection.link_to",
    "Link to",
    "Opens the Link to field above the selection (#226): a web page, an email address or a " +
      "block link typed or pasted there links the selected blocks with board.block.link when " +
      "Enter is pressed; Escape closes it, and Enter on an empty field takes the link away. " +
      "Ctrl+K: in an edit the same key links the selected text (app.text.link).",
    NOTHING,
    [{ keys: "Ctrl+K", when: "selection" }],
  ),
  view(
    "app.style.eyedropper",
    "Pick a color from the board",
    "Starts the eyedropper on the selected blocks (#220): a loupe shows the color under the " +
      "pointer, read from what each block stores (its border within its width, its text over a " +
      "line of it, its fill elsewhere, the board's own color between blocks); a click sets it on " +
      "the field named, the fill unless border or textColor is, as one change; Escape or a " +
      "right-click stops it. Blocks that do not take the color, a sticky's fill a custom one, " +
      "and blocks locked or held by someone else are left as they are.",
    EYEDROPPER_INPUT,
    [{ keys: "I", when: "selection" }],
  ),
  view(
    "app.link.follow",
    "Open link",
    "Follows what a block links to (#226), as pressing its link badge does, a click on a linked " +
      "block where the board is only viewed or presenting, or Ctrl+click while it is edited " +
      "(#1253), or `href`, a link written in a comment (#208): a block link goes to its blocks, " +
      "keeping the way back; a web page or an email address opens in the browser or mail " +
      "program through the core, the first link to each site this session asking first, and " +
      "the page itself never navigates. With neither `block` nor `href`, it follows the link of " +
      "the last block selected. A block that links nowhere says so.",
    LINK_FOLLOW_INPUT,
    [{ keys: "Ctrl+Shift+Enter", when: "selection" }],
  ),
  view(
    "app.embed.activate",
    "Play video",
    "Plays the link card `block` in place (#182): a YouTube, Vimeo or Loom address loads that " +
      "provider's player, sandboxed, in a frame over the card, from the provider's privacy " +
      "enhanced address, and nothing is loaded from a video site before this. One player plays " +
      "at a time, so playing another card puts the first away; the player is also put away " +
      "when its card leaves the screen or is under 200 pixels wide, and on Escape. Which card " +
      "plays is the person's own: it is never saved, synced or shown to anyone else. A card " +
      "that is not one of those providers' videos, and a computer that is offline, say so.",
    LINK_BLOCK_INPUT,
  ),
  view(
    "app.embed.deactivate",
    "Close video player",
    "Puts the playing video away and shows its card again (#182). Nothing plays afterwards.",
    NOTHING,
  ),
  view(
    "app.selection.copy_link",
    "Copy link",
    "Copies a link to the selected blocks (`notorious://boards/{board}/blocks/{ids}`, at most " +
      "100) to the system clipboard as text, and as an anchor titled by the first block's name " +
      "(#225). With `ids` it links those blocks instead and leaves the selection and the view " +
      "as they are, as a Frames panel row's Copy link does (#1309); an id that is no block on " +
      "the board refuses the whole copy. Go to block, or an agent's resource read, follows it.",
    COPY_LINK_INPUT,
  ),
  view(
    "app.selection.copy_id",
    "Copy id",
    "Copies the ids of the selected blocks (at most 1,000), one to a line in the order " +
      "selected, to the system clipboard as text (#227). An agent reads ids from any read.",
    NOTHING,
  ),
  view(
    "app.view.go_to",
    "Go to block",
    "Opens the board a block link names, fits its blocks on screen with an eased zoom, selects " +
      "them and rings them for a second (#225). Blocks no longer on the board are left out and " +
      "said; a board that is not in this vault is refused.",
    GO_TO_INPUT,
  ),
  view(
    "app.board.open_link",
    "Open board",
    "Opens the board a board link card points at in this window, and keeps the way back to " +
      "this board, its view and the card (ADR-0072). Refused for a card whose board was " +
      "deleted, is not in the vault, or is this board.",
    LINK_BLOCK_INPUT,
  ),
  view(
    "app.board.link_board",
    "Link a board",
    "Opens the list of the vault's boards, this one left out, to pick one; the card for it " +
      "goes where asked, or in the middle of the view.",
    LINK_PLACE_INPUT,
  ),
  view(
    "app.board.change_link",
    "Change board",
    "Opens the list of the vault's boards, this one left out, to point a board link card at " +
      "another board with `board.link.retarget`.",
    LINK_BLOCK_INPUT,
  ),
  view(
    "app.board.restore_link",
    "Restore board",
    "Puts back the deleted board a board link card points at, from Recently deleted, with " +
      "`vault.entry.restore`.",
    LINK_BLOCK_INPUT,
  ),
  view(
    "app.board.rename_link",
    "Rename linked board",
    "Renames the board a board link card points at, with `vault.entry.rename`, as typing the " +
      "name of a new sub board on its card does. The same name only ends the naming.",
    LINK_NAME_INPUT,
  ),
] as const satisfies readonly ViewCommand[];
