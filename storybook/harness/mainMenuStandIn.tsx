/**
 * @module
 * What the stories that draw the navigation panel put behind its Main menu button. The app opens
 * its main menu from that button (`app.tsx`); a story with a handler that does nothing draws a button
 * that says it opens a menu and opens none, which the keyboard walk (`storybook:keyboard`) reports as
 * a menu that Enter does not open. This stand-in opens a small menu the same way, against the button.
 */
import { type ReactNode, useState } from "react";
import { PopupMenu } from "../../packages/app/src/overlays.tsx";

/**
 * The handler to give the panel's `onMainMenu`, and the menu it opens, to draw beside the panel.
 */
export interface MainMenuStandIn {
  /**
   * Opens the menu against the button that was pressed.
   */
  readonly open: (anchor: HTMLElement) => void;
  /**
   * Opens the menu of board `board` at a point, as a row's More button and a right press do.
   */
  readonly openBoardMenu: (board: string, at: { readonly x: number; readonly y: number }) => void;
  /**
   * The menu while it is open, and nothing while it is not.
   */
  readonly menu: ReactNode;
}

/**
 * A main menu for a story's panel: it opens on the button, closes on Escape or a choice, and has
 * two rows.
 */
export function useMainMenuStandIn(): MainMenuStandIn {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [board, setBoard] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const menu = anchor !== null
    ? (
      <PopupMenu
        at={{ x: 8, y: 48 }}
        anchor={anchor}
        placement="top-start"
        label="Main menu"
        hold
        entries={[{ label: "Settings" }, { label: "Keyboard shortcuts" }]}
        onClose={() => setAnchor(null)}
      />
    )
    : board !== null
    ? (
      <PopupMenu
        at={board}
        label="Board actions"
        hold
        entries={[{ label: "Rename" }, { label: "Delete" }]}
        onClose={() => setBoard(null)}
      />
    )
    : null;
  return {
    open: setAnchor,
    openBoardMenu: (...[, at]) => setBoard(at),
    menu,
  };
}
