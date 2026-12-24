/**
 * @module
 * A press on a checklist box (#1742, #1740): the line it sits on is turned on or off by the
 * command an agent calls, `board.text.check`, one change and one undo step, whether the box is a
 * note's task line or a text block's checklist line. The press runs through the card's actions, as a
 * card's own buttons do, so it is held to what every edit of the person's is held to: a board that is
 * read only refuses it and says why (an earlier version shows the boxes it had then, and a press
 * there must never tick the board as it is now, #3999), and a locked block says how to unlock it. The
 * key it names works on the selection of a board that has the keyboard, so a press on a locked
 * block's box selects the block and leaves a field the person was typing in, as a press on its words
 * does. On any other block the selection stays as it is. A card drawn alone (no board) does nothing.
 */
import { useCallback, useContext } from "react";
import type { SceneBlock } from "@notorious/canvas";
import { translate } from "../../language.ts";
import { CardActionsContext } from "./cardActions.ts";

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
 * The press handler of `block`'s checklist boxes: it runs `board.text.check` for the line, and the
 * board says a refusal. A locked block is selected first and alone, so the key the refusal names
 * unlocks it and nothing else.
 */
export function useCheckLine(block: Pick<SceneBlock, "id" | "locked">): CheckLine {
  const actions = useContext(CardActionsContext);
  const { id, locked } = block;
  return useCallback((line: number) => {
    if (locked) actions.selectAlone?.(id);
    actions.run("board.text.check", { id, line });
  }, [actions, id, locked]);
}
