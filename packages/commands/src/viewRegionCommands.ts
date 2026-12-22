/**
 * @module
 *
 * The region, selection edit, zoom, grid and export view commands.
 */
import type { ViewCommand } from "./registry.ts";
import {
  arrowKeys,
  CENTER_INPUT,
  EXPORT_OPEN_INPUT,
  GRID_INPUT,
  NOTHING,
  NUDGE,
  NUDGE_INPUT,
  PAN_INPUT,
  panKeys,
  SHOWN_INPUT,
  SNAP_INPUT,
  view,
  WHEEL_INPUT,
  ZOOM_ANY_INPUT,
  ZOOM_INPUT,
  ZOOM_STEP_INPUT,
} from "./viewCommandInputs.ts";

/**
 * The region, selection edit, zoom, grid and export view commands.
 */
export const VIEW_REGION_COMMANDS = [
  view(
    "app.region.board",
    "Skip to the board",
    "Moves the keyboard to the board itself, past the title bar, the tool rail and who is here, as " +
      "the first skip link does (#1731).",
    NOTHING,
    [],
  ),
  view(
    "app.region.first_block",
    "Skip to first block",
    "Selects the first block in reading order, the highest and then the leftmost, brings it on " +
      "screen if it is not and moves the keyboard to the board, as the second skip link does; " +
      "refused when the board has no block yet (#1731).",
    NOTHING,
    [],
  ),
  view(
    "app.toolbar.focus",
    "Go to the toolbar",
    "Moves the keyboard to the selection's context toolbar, on its first control: Left and Right " +
      "move along it, Enter or Space runs a control, and Escape comes back to the board with the " +
      "selection kept (#64). Inside an edit, Ctrl+Enter still finishes the edit.",
    NOTHING,
    [{ keys: "Ctrl+Enter", when: "selection" }],
  ),
  view(
    "app.selection.edit",
    "Edit",
    "Opens the one selected block for editing where it sits: its text, or a frame's name; " +
      "on one selected group, selects the blocks it holds (#189); on one selected line, its " +
      "first label or a new one (#67); with none and an add tool armed, places one (#1891).",
    NOTHING,
    [{ keys: "Enter", when: "board" }],
  ),
  view(
    "app.selection.rename",
    "Rename",
    "Renames the one selected block where it sits: a block with a header (a note, a frame, a " +
      "diagram, a link) opens its name in the header with the whole name selected, as a double " +
      "click on the header's title does; any other block opens what Enter opens.",
    NOTHING,
    [{ keys: "F2", when: "selection" }],
  ),
  view(
    "app.selection.nudge",
    "Nudge the selection",
    "Moves the selection, and what its frames hold, by x and y board units, as one change.",
    NUDGE_INPUT,
    arrowKeys(NUDGE.step, NUDGE.large, "selection"),
  ),
  view(
    "app.view.pan",
    "Move the view",
    "Moves the view by x and y, in screen pixels or in parts of the view (1 is the whole view).",
    PAN_INPUT,
    panKeys(),
  ),
  view(
    "app.view.center_on",
    "Center the view",
    "Glides the view, at its zoom, to put the board point x, y in its middle: what a click in " +
      "the minimap does (#146). With reduced motion it jumps there.",
    CENTER_INPUT,
  ),
  view(
    "app.view.zoom_in",
    "Zoom in",
    "Zooms in one step up the ladder of levels (1, 2, 3, 5, 10, 15, 20, 25, 33, 50, 75, 100, " +
      "125, 150, 200, 300 and 400%), about the pointer over the board, else the middle of the " +
      "view, or the middle with `anchor: center`.",
    ZOOM_STEP_INPUT,
    [
      { keys: "Ctrl++", when: "always", repeat: true },
      { keys: "Ctrl+=", when: "always", repeat: true },
    ],
  ),
  view(
    "app.view.zoom_out",
    "Zoom out",
    "Zooms out one step down the ladder of levels, about the pointer over the board, else the " +
      "middle of the view, or the middle with `anchor: center`.",
    ZOOM_STEP_INPUT,
    [{ keys: "Ctrl+-", when: "always", repeat: true }],
  ),
  view(
    "app.view.zoom",
    "Zoom",
    "Zooms one step in or out along the ladder (`step`), or glides to a level in percent " +
      "(`to`, kept within 1 to 400), about `anchor` in screen pixels or the middle of the " +
      "view. Exactly one of step and to.",
    ZOOM_ANY_INPUT,
  ),
  view(
    "app.view.zoom_to",
    "Zoom to a level",
    "Glides to a zoom level, 1 being 100%, from 1% to 400%.",
    ZOOM_INPUT,
    [
      { keys: "Ctrl+0", when: "always", input: { zoom: 1 } },
      { keys: "Shift+0", when: "board", input: { zoom: 1 } },
    ],
  ),
  view(
    "app.view.fit",
    "Zoom to fit",
    "Glides to show every block on the board.",
    NOTHING,
    [{ keys: "Shift+1", when: "board" }, { keys: "Alt+1", when: "board" }],
  ),
  view(
    "app.view.home",
    "Go to start view",
    "Glides to the board's start view, fitted to the window. Available only when the board " +
      "has one (board.startview.set).",
    NOTHING,
  ),
  view(
    "app.view.fit_selection",
    "Zoom to selection",
    "Glides to show the selected blocks.",
    NOTHING,
    [{ keys: "Shift+2", when: "selection" }, { keys: "Alt+2", when: "selection" }],
  ),
  view(
    "app.view.grid",
    "Show or hide the grid",
    "Draws the board's grid as `dots` or `lines`, or hides it with `none` (`style`); or shows " +
      "or hides it (`visible`). With neither, switches between hidden and the last style shown. " +
      "Snapping keeps the same step with the grid hidden.",
    GRID_INPUT,
    [{ keys: "G", when: "board" }],
  ),
  view(
    "app.view.wheel",
    "Choose what the scroll wheel does",
    "Sets what a mouse wheel does on this device: `pans` the board, the default, or `zooms` it " +
      "at the pointer by one step a notch, Shift with the wheel then panning sideways. A " +
      "touchpad's two-finger scroll pans in both, and Ctrl or Meta with the wheel always zooms.",
    WHEEL_INPUT,
  ),
  view(
    "app.view.minimap",
    "Show or hide the minimap",
    "Shows or hides the minimap; without `visible`, switches it. Below 1024 pixels wide the " +
      "minimap hides on its own, and this shows it over the board for now without changing " +
      "the preference.",
    SHOWN_INPUT,
    [{ keys: "M", when: "board" }],
  ),
  view(
    "app.help.shortcuts",
    "Keyboard shortcuts",
    "Opens the keyboard shortcuts sheet docked at the bottom of the board.",
    NOTHING,
    [{ keys: "F1", when: "always" }],
  ),
  view(
    "app.shortcuts.toggle",
    "Show or hide keyboard shortcuts",
    "Opens the keyboard shortcuts sheet docked at the bottom of the board, or closes it.",
    NOTHING,
    [{ keys: "Ctrl+?", when: "always" }, { keys: "?", when: "board" }],
  ),
  view(
    "app.view.snap_to_grid",
    "Snap to the grid",
    "Turns snapping moved blocks to the grid on or off.",
    SNAP_INPUT,
  ),
  view(
    "app.menu.open",
    "Open the menu",
    "Opens the right-click menu for the selection, or the board's menu with nothing selected.",
    NOTHING,
    [{ keys: "Shift+F10", when: "board" }, { keys: "ContextMenu", when: "board" }],
  ),
  view(
    "app.export.open",
    "Export board",
    "Opens the export dialog for the board. With `format` png it opens on a PNG picture, of " +
      "`blocks` when they are named (a frame and what it holds, #236) or else of the selection; " +
      "with svg or mmd on the Mermaid diagrams among them, each one's drawing or source as a " +
      "file (#1263); with markdown or csv, on the files of `blocks` or of the selection, or of the " +
      "whole board when none is selected (#2612); with canvas, on the board's JSON Canvas file. " +
      "Nothing is saved until the person chooses where.",
    EXPORT_OPEN_INPUT,
    [{ keys: "Ctrl+Shift+E", when: "board" }],
  ),
  view(
    "app.export.draw_area",
    "Draw an area to export",
    "Steps the open Export dialog aside to draw the part of the board to export (#1735): drag " +
      "to draw, drag a handle or inside to resize or move, arrows move, Shift and arrows resize, " +
      "Enter keeps it, Escape goes back. A person's command; an agent passes `area` to board.export.*.",
    NOTHING,
  ),
] as const satisfies readonly ViewCommand[];
