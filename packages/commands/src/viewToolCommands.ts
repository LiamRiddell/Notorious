/**
 * @module
 *
 * The tool, selection and clipboard view commands.
 */
import type { ViewCommand } from "./registry.ts";
import { RAIL_REORDER_INPUT, RAIL_SLOT_INPUT, RAIL_TOOL_INPUT } from "./railInputs.ts";
import {
  BLOCK_RELOAD_INPUT,
  NOTHING,
  PASTE_INPUT,
  SHOWN_INPUT,
  TOOL_INPUT,
  TOOL_LOCK_INPUT,
  view,
} from "./viewCommandInputs.ts";

/**
 * The tool, selection and clipboard view commands.
 */
export const VIEW_TOOL_COMMANDS = [
  view(
    "app.tool.set",
    "Pick a tool",
    "Picks the tool the person's next press on the board uses: select, hand (pan), connect " +
      "(a line between two blocks), comment (a click pins a comment thread on the board, a block or a " +
      "connector, and the tool stays in use), or a kind's add tool, with the choice of its flyout when " +
      "given (a shape's outline). With `locked`, a one-time tool stays after each placement " +
      "(#175). Tools belong to one person and never sync.",
    TOOL_INPUT,
  ),
  view(
    "app.tool.lock",
    "Lock the tool",
    "Keeps the one-time tool in use after each placement, so a person can place many blocks in " +
      "a row, or lets it go back to Select again; with no input, switches its lock (Q, #175). " +
      "Select and Hand are never one-time, so there is nothing to lock. Picking any tool ends " +
      "a lock.",
    TOOL_LOCK_INPUT,
    [{ keys: "Q", when: "board" }],
  ),
  view(
    "app.tool.slot",
    "Pick the tool in a rail slot",
    "Picks the tool in the given place of this person's tool rail, counted from 1 at the top in " +
      "their own order (fiveStars 02), the way the number keys do. The slot's first tool is picked " +
      "(Select for the first slot) and its flyout opens as its own key does. Refused for a place " +
      "the rail has no slot at, or a slot with no tool of its own. The digits stay the floating " +
      "emoji's (#984) until the owner gives them to the rail, so it has no key yet.",
    RAIL_SLOT_INPUT,
  ),
  view(
    "app.tool.pin",
    "Pin a tool to the rail",
    "Adds a tool to the end of this person's tool rail (#207), as the pin toggle in the More " +
      "tools panel does. The layout is the person's own, kept on this device and never in a " +
      "vault. Refused, changing nothing, for a tool no slot has, one already pinned, or a rail " +
      "that already pins 50.",
    RAIL_TOOL_INPUT,
  ),
  view(
    "app.tool.unpin",
    "Unpin a tool from the rail",
    "Takes a tool off this person's tool rail (#207); it stays in the More tools panel. Select " +
      "and Hand cannot be unpinned. Refused for a tool that is not pinned.",
    RAIL_TOOL_INPUT,
  ),
  view(
    "app.tool.reorder",
    "Reorder the rail's tools",
    "Puts this person's pinned tools in a new order (#207). `tools` must name every pinned tool " +
      "exactly once; Select and Hand stays first (leave it out or name it first). Refused for " +
      "a list over 50, a repeated name, a tool no slot has, or a list that is not the pinned " +
      "tools.",
    RAIL_REORDER_INPUT,
  ),
  view(
    "app.tool.reset_layout",
    "Reset the rail to its default",
    "Goes back to the default tool rail: every tool pinned, in the default order (#207).",
    NOTHING,
  ),
  view(
    "app.tool.panel",
    "Show or hide the More tools panel",
    "Opens the More tools panel beside the rail (#207), listing every tool with its icon, name, " +
      "key and a pin toggle, and a search field; or closes it. Without `visible`, switches it.",
    SHOWN_INPUT,
  ),
  view(
    "app.view.toggle_chrome",
    "Hide or show all the controls",
    "Hides the tool rail, the context toolbar, the minimap, the zoom card and every panel for " +
      "a clean view (#207), or shows them again; without `visible`, switches them. Board " +
      "content and the selection are unaffected, and Find still opens. Escape also shows them.",
    SHOWN_INPUT,
    [{ keys: "Ctrl+\\", when: "board" }],
  ),
  view(
    "app.board.escape",
    "Step back",
    "Does the first of these that applies: stops a gesture under way, stops following " +
      "someone's view (#153), ends a tag highlight (#987), returns to the select tool keeping the " +
      "selection, selects the " +
      "group the selection is inside (#189), or clears the selection.",
    NOTHING,
    [{ keys: "Escape", when: "board" }],
  ),
  view(
    "app.selection.remove",
    "Delete",
    "Removes every selected block that is not locked, as one change: a frame with everything " +
      "inside it and every connector touching what goes (board.block.remove with contents), " +
      "a locked block inside staying where it is.",
    NOTHING,
    [{ keys: "Delete", when: "selection" }, { keys: "Backspace", when: "selection" }],
  ),
  view(
    "app.selection.copy",
    "Copy",
    "Copies the selection to the system clipboard: the blocks as a board fragment, with what " +
      "their frames hold and the connectors inside, their text as Markdown, and simple HTML.",
    NOTHING,
    [{ keys: "Ctrl+C", when: "selection", native: true }],
  ),
  view(
    "app.selection.copy_style",
    "Copy style",
    "Keeps the style of the first selected block or line for Paste style (#127, #1901): its " +
      "colors, border, corners, text, caps, shape and jumps. Ctrl+Alt+C runs it. No change.",
    NOTHING,
    [{ keys: "Ctrl+Alt+C", when: "selection" }],
  ),
  view(
    "app.style.reset_default",
    "Reset default style",
    "Forgets the style last set on each selected kind on this board (#200), so the next block " +
      "of that kind, or line, takes its own style again. Kept on this device only.",
    NOTHING,
  ),
  view(
    "app.selection.paste_style",
    "Paste style",
    "Sets the style kept by Copy style on the selected blocks or lines as one change (#127, " +
      "#1901), each taking only the fields its kind takes; the fields left out are named. " +
      "Nothing happens before a style is copied.",
    NOTHING,
    [{ keys: "Ctrl+Alt+V", when: "selection" }],
  ),
  view(
    "app.selection.cut",
    "Cut",
    "Copies the selection to the system clipboard, then removes it as one change.",
    NOTHING,
    [{ keys: "Ctrl+X", when: "selection", native: true }],
  ),
  view(
    "app.block.reload",
    "Reload block",
    "Draws a block's card again from its kind's module after it failed to draw, which its card " +
      "says with a Reload block button (#95). It changes nothing on the board; a block whose card " +
      "is drawn already is drawn the same again.",
    BLOCK_RELOAD_INPUT,
  ),
  view(
    "app.board.paste",
    "Paste",
    "Pastes a copy of blocks from the system clipboard with board.blocks.paste: centered on " +
      "`at`, the pointer over the board or the middle of the view, or into the one frame " +
      "selected; the pasted blocks are selected.",
    PASTE_INPUT,
    [{ keys: "Ctrl+V", when: "board", native: true }],
  ),
] as const satisfies readonly ViewCommand[];
