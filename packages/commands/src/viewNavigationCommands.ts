/**
 * @module
 *
 * The import, find and navigation view commands.
 */
import { NAV_PANEL_COMMAND } from "./navPanelCommand.ts";
import { SETTINGS_FIND_COMMAND, SETTINGS_OPEN_COMMAND } from "./settingsCommands.ts";
import type { ViewCommand } from "./registry.ts";
import {
  FIND_OPEN_INPUT,
  FIND_SET_INPUT,
  NAV_GO_INPUT,
  NAV_NEW_WINDOW_INPUT,
  NAV_OPEN_INPUT,
  NAV_SWITCH_INPUT,
  NOTHING,
  view,
} from "./viewCommandInputs.ts";

/**
 * The import, find and navigation view commands.
 */
export const VIEW_NAVIGATION_COMMANDS = [
  view(
    "app.import.open",
    "Import",
    "Opens Windows' Open dialog to bring in Markdown notes or a JSON Canvas file as a board.",
    NOTHING,
  ),
  view("app.import.folder", "Import folder", "Imports the boards of an exported folder.", NOTHING),
  view(
    "app.find.open",
    "Find on the board",
    "Opens the find bar at the top of the board (#210) with the field focused and the last " +
      "query selected, or with `query` typed into it. Matches are outlined in amber and the rest " +
      "of the board dims. An open edit is finished first. The key applies everywhere, so it " +
      "never opens the webview's own find. Agents find with board.find.",
    FIND_OPEN_INPUT,
    [{ keys: "Ctrl+F", when: "always" }],
  ),
  view(
    "app.find.replace_open",
    "Find and replace",
    "Opens the find bar with its replace row (#1252): the words to find, the words to put in " +
      "their place, Match case and Whole word, and the buttons Replace and Replace all. Like " +
      "Find on the board it takes the keyboard, finishes an open edit first and never opens the " +
      "webview's own find. Agents replace with board.text.replace.",
    FIND_OPEN_INPUT,
    [{ keys: "Ctrl+H", when: "always" }],
  ),
  view(
    "app.find.set",
    "Change what is found",
    "Sets the find bar's query (read to 256 characters, as plain text) and the family of " +
      "content it looks in (the bar's filter), then outlines the matches, dims the rest and " +
      "counts them. Nothing is current until Next match. Opens the bar when it is closed. " +
      "An empty query, or one of spaces, finds nothing and dims nothing. `replacement`, " +
      "`matchCase` and `wholeWord` set what Replace and Replace all read, and `replacing` shows " +
      "or hides the replace row; they change no match, since the matches are the search " +
      "index's, near spellings included.",
    FIND_SET_INPUT,
  ),
  view(
    "app.find.replace",
    "Replace",
    "Replaces the words in the find bar with the replacement, once: the first occurrence in the " +
      "current match, or the first match that holds the words when none is current (#1252). It " +
      "is one change and one undo step, and the status line says what changed and, when a " +
      "block is locked or held by someone else, that it was left alone. Available while the bar " +
      "is open; Enter in the replace field runs it. Agents replace with board.text.replace.",
    NOTHING,
  ),
  view(
    "app.find.replace_all",
    "Replace all",
    "Replaces every occurrence of the words in the find bar with the replacement on the whole " +
      "board, in the family of content the bar looks in (#1252): one change and one undo step. " +
      "Match case and whole word apply; a locked block and a block someone else holds are left " +
      "alone and named in the status line. Available while the bar is open; Ctrl+Enter in the " +
      "replace field runs it. Agents replace with board.text.replace.",
    NOTHING,
  ),
  view(
    "app.find.next",
    "Next match",
    "Goes to the next match, wrapping from the last to the first, and brings it to the middle " +
      "of the view in 200 ms (at once with reduced motion), at the zoom the board has unless " +
      "the match would be under 32 pixels or larger than the room on screen, when it zooms to " +
      "fit it with 20% around. Available while the bar is open.",
    NOTHING,
    [{ keys: "F3", when: "always" }],
  ),
  view(
    "app.find.previous",
    "Previous match",
    "Goes to the previous match, wrapping from the first to the last, as Next match does. " +
      "Available while the bar is open.",
    NOTHING,
    [{ keys: "Shift+F3", when: "always" }],
  ),
  view(
    "app.find.select_all",
    "Select every match",
    "Selects every match, locked ones included (they stay locked), and closes the bar. " +
      "Available while the bar is open.",
    NOTHING,
    [{ keys: "Alt+Enter", when: "always" }],
  ),
  view(
    "app.find.close",
    "Close find",
    "Closes the find bar and takes away the outlines and the dimming. The current match, if " +
      "there is one, becomes the selection.",
    NOTHING,
  ),
  view(
    "app.command_bar.open",
    "Command palette",
    "Opens the command palette over whatever is showing (#493): a field that lists every " +
      "command that can run now, with its keys, narrowing as words are typed; Up and Down " +
      "move, Enter runs the one chosen, and Escape closes it. Ctrl+/ opens it; Ctrl+K is the " +
      "link key.",
    NOTHING,
    [{ keys: "Ctrl+/", when: "board" }],
  ),
  view(
    "app.nav.go",
    "Go to Home or a level of the path",
    "Goes to the page of one level of the path above a board (ADR-0278): `vault` shows Home, " +
      "`project` shows the page of the board's project (or the project last shown on Home), and " +
      "`board` renames the board shown in place. Changes only the person's own screen.",
    NAV_GO_INPUT,
    [{ keys: "Ctrl+1", when: "always", input: { level: "vault" } }],
  ),
  view(
    "app.nav.switch",
    "Switch vault, project or board",
    "Shows another vault (in this window), project (its page) or board (opened). An id that " +
      "names nothing in the vault is refused, as is a vault another window holds, which is " +
      "named (ADR-0278, ADR-0271). Changes only the person's own screen.",
    NAV_SWITCH_INPUT,
  ),
  view(
    "app.nav.open",
    "Go to a board, project or vault",
    "Opens the navigation panel (ADR-0462) with its search field focused, and starts a search " +
      "for `query`. Enter opens the row chosen; Escape clears the search and gives the keyboard back. Pressed in Settings it leaves " +
      "Settings first.",
    NAV_OPEN_INPUT,
    [{ keys: "Ctrl+O", when: "always" }],
  ),
  NAV_PANEL_COMMAND,
  SETTINGS_OPEN_COMMAND,
  SETTINGS_FIND_COMMAND,
  view(
    "app.nav.new_board",
    "New board",
    "Makes a blank board in the project of the board shown (or the project shown on Home), " +
      "opens it, and puts its name ready to type over (S-BOARD-NEW).",
    NOTHING,
    [{ keys: "Ctrl+T", when: "always" }],
  ),
  view(
    "app.nav.new_project",
    "New project",
    "Shows Home and opens the New project dialog (S-PROJECT-NEW).",
    NOTHING,
    [{ keys: "Ctrl+Shift+P", when: "always" }],
  ),
  view(
    "app.nav.new_vault",
    "New vault",
    "Opens the New vault dialog over whatever is showing (#1380): it asks the vault's name and " +
      "the folder it goes in, makes it with `app.vault.create` and shows it in this window.",
    NOTHING,
  ),
  view(
    "app.nav.open_vault",
    "Open vault",
    "Opens the Open vault dialog over whatever is showing (#1380): it asks for a vault's folder " +
      "and opens it with `app.vault.open` in this window, or brings forward the window that " +
      "already shows it.",
    NOTHING,
  ),
  view(
    "app.nav.new_window",
    "New window",
    "Shows a vault in a window of its own with `app.vault.open_in_window` (#1380): `vault` by its " +
      "id on the recent list, or with none the vault opened most recently that no window shows. " +
      "A vault shows in one window at a time (ADR-0271), so the vault on screen here never opens " +
      "twice; with no such vault, or no room for another window, it says why.",
    NAV_NEW_WINDOW_INPUT,
    [{ keys: "Ctrl+Shift+N", when: "always" }],
  ),
] as const satisfies readonly ViewCommand[];
