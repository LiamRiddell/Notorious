/// <reference lib="dom" />
/**
 * @module
 * The board switch story's one component (#472): the harness drawing one of two boards with its
 * one kit card layer, as the app's board screen keeps one layer across boards, and a button that
 * switches to the other board. The two notes board and the two frames board share no block, so
 * a card of the board left is told apart from the board shown by its id.
 */
import { type ReactNode, useMemo, useState } from "react";
import { BoardHarness } from "./boardHarness/boardHarness.tsx";
import { framesBoard } from "./fixtures/structureBoards.ts";
import { notesBoard } from "./fixtures/noteBoards.ts";
import { cameraOnMiddle } from "./screenGeometry.ts";

/**
 * The two boards the story switches between, by the label each board's region carries.
 */
export const SWITCHED_BOARDS = Object.freeze({
  first: Object.freeze({ label: "Two notes", board: notesBoard }),
  second: Object.freeze({ label: "Two frames", board: framesBoard }),
});

/**
 * The attribute of the button that switches boards; its value names the board shown.
 */
export const SWITCH_ATTRIBUTE = "data-switch-board";

/**
 * Two boards, one shown at 100% so the kit's cards draw them, and a button to switch.
 */
export function BoardSwitchStory(): ReactNode {
  const [shown, setShown] = useState<"first" | "second">("first");
  const entry = SWITCHED_BOARDS[shown];
  const board = useMemo(() => entry.board(), [entry]);
  const camera = useMemo(
    () =>
      cameraOnMiddle(board.blocks, 1, {
        width: innerWidth - 16,
        height: innerHeight - 16,
      }),
    [board],
  );
  const switchProps = { [SWITCH_ATTRIBUTE]: shown };
  return (
    <div style={{ position: "relative" }}>
      <button
        type="button"
        {...switchProps}
        onClick={() => setShown((current) => current === "first" ? "second" : "first")}
        style={{
          position: "absolute",
          top: 16,
          right: 16,
          zIndex: 10,
          padding: "6px 12px",
          background: "var(--background)",
          color: "var(--foreground)",
          border: "1px solid var(--border)",
          borderRadius: 6,
        }}
      >
        Switch board
      </button>
      <BoardHarness
        board={board}
        label={entry.label}
        {...(camera === undefined ? {} : { camera })}
      />
    </div>
  );
}
