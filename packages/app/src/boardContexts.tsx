/**
 * @module
 * What the board screen hands every card it draws besides its block: the board's `BoardCall`, by
 * which a note reaches the core, and the find bar's marks (#1875), by which a note shows which of
 * its lines hold the words found. The marks are read from the find bar's view in the store, and
 * change only when the words, the matches or the match shown change, so a card at rest is drawn
 * again only by a find.
 */
import { type ReactNode, useMemo } from "react";
import type { BoardCall } from "./blocks/shared/notePart.ts";
import { BoardCallContext } from "./blocks/shared/noteParts.ts";
import { FindMarksContext, findMarksOf } from "./blocks/shared/findMarks.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The board's call and the find's marks, around the cards.
 */
export function BoardContexts(
  props: { readonly call: BoardCall | null; readonly children: ReactNode },
): ReactNode {
  const find = useBoardStore((state) => state.find);
  const query = find?.query;
  const matches = find?.matches;
  const current = find?.current;
  const marks = useMemo(
    () =>
      query === undefined || matches === undefined || current === undefined
        ? null
        : findMarksOf({ query, matches, current }),
    [query, matches, current],
  );
  return (
    <BoardCallContext.Provider value={props.call}>
      <FindMarksContext.Provider value={marks}>{props.children}</FindMarksContext.Provider>
    </BoardCallContext.Provider>
  );
}
