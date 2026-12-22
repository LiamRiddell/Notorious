/**
 * @module
 * Where the smoke runs press to open the boards menu. The board's island holds the path pill, a
 * button whose name is "<place>, board switcher" and changes with the project and board shown, so
 * the runs find it by the `data-measure` attribute the island gives it (`boardTitle.tsx`) and not
 * by its name. A test reads the app's source for that attribute, so a change to the island fails
 * there and not in a run on the built app.
 */

/**
 * The button that opens the boards menu: the path pill in the board's island.
 */
export const BOARD_SWITCHER = 'button[data-measure="board-island-path"]';
