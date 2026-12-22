/**
 * @module
 * A press on a checklist box (#1742, #1740): the line it sits on is turned on or off by the
 * command an agent calls, `board.text.check`, one change and one undo step, whether the box is a
 * note's task line or a text block's checklist line. The press runs through the board's call, so
 * it is a command like any other and a card drawn alone (no board) does nothing.
 */
import { useCallback, useContext } from "react";
import { translate } from "../../language.ts";
import { BoardCallContext } from "./noteParts.ts";

/**
 * What a press on a box asks of a block's text: the line, counted from 0.
 */
export type CheckLine = (line: number) => void;

/**
 * The accessible name of a checklist box, in the language shown: the line's words label the line,
 * and the box says what it is (#1740).
 */
export function checkItemName(): string {
  return translate("board.checkItem");
}

/**
 * The press handler of block `blockId`'s checklist boxes: it runs `board.text.check` for the line
 * and hands a failure to the page's watchdog.
 */
export function useCheckLine(blockId: string): CheckLine {
  const call = useContext(BoardCallContext);
  return useCallback((line: number) => {
    if (call === null) return;
    const commands = [{ command: "board.text.check", input: { id: blockId, line } }];
    call.call("board.run", { board: call.board, commands, note: null }).catch(
      (error: unknown) => reportError(error),
    );
  }, [call, blockId]);
}
