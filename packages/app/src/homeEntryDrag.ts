/// <reference lib="dom" />
/**
 * @module
 * Home's side of dragging a board card or row onto a project row (#3441): one pointer handler for
 * the whole page, since every card and row already carries its entry (`ENTRY_ATTRIBUTE`), and the
 * host the drag runs against, which reads the tree as it is at each move and runs the same move the
 * Move to project menu entry runs.
 */
import { type PointerEvent, useRef } from "react";
import { type EntryDrag, type EntryDragHost, pressOnBoard } from "./entryDrag.ts";
import { ENTRY_ATTRIBUTE } from "./entryContextMenu.ts";
import { translate } from "./language.ts";
import { useNavStore } from "./navStore.ts";
import { useAppStore } from "./store/appStore.ts";
import type { TreeEntry } from "./types.ts";

/**
 * The host of a drag: `entries` read at the time, `move` the menu's move (left out where the app
 * cannot move a board), and a refusal said as the window's notice.
 */
export function entryDragHost(
  entries: () => readonly TreeEntry[],
  move: (board: TreeEntry, project: string) => void,
): EntryDragHost {
  return {
    entries,
    move,
    refuse: (why) =>
      useNavStore.getState().setNotice(
        translate(why === "project-gone" ? "vaultHome.dropProjectGone" : "vaultHome.dropBoardGone"),
      ),
  };
}

/**
 * The tree as the store holds it this instant, or `fallback` while no app is open. A drag reads
 * this at each move and at the drop, never the entries a render saw, which lag a delete by a frame.
 */
export function liveEntries(fallback: readonly TreeEntry[]): readonly TreeEntry[] {
  return useAppStore.getState().app?.entries ?? fallback;
}

/**
 * What a control inside a card or row is: a button, link, field or an element with such a role.
 */
const CONTROL_SELECTOR =
  "button, a[href], input, select, textarea, summary, [role='button'], [role='menuitem'], [role='checkbox'], [role='switch']";

/**
 * The link the kit stretches over a board's card (`homeBoards.tsx`, #3923).
 */
const CARD_LINK = ".nui-board-card__link";

/**
 * Whether a press at `target` is on a control inside the board's card or row (the More and Star
 * buttons), which acts on its own and never starts a drag. The card or row itself being a button
 * does not count; only a control within it does.
 */
export function pressIsOnInnerControl(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  const control = target.closest(CONTROL_SELECTOR);
  const entry = target.closest(`[${ENTRY_ATTRIBUTE}]`);
  // The name's link, stretched over a grid card so the card is a Tab stop (#3923), is the card.
  if (control?.matches(CARD_LINK) === true) return false;
  return control !== null && entry !== null && control !== entry && entry.contains(control);
}

/**
 * Whether a native drag would start on the card's link: the browser drags a link by its address,
 * which would end the pointer drag of the board to a project, so the page stops it.
 */
export function dragStartsOnCardLink(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return target.closest(CARD_LINK) !== null;
}

/**
 * The pointer handler for Home's page: a press on a board card or row may become a drag to a
 * project row. With no `move` (the app cannot move boards) there is nothing to drag to, so the
 * handler does nothing.
 */
export function useBoardDrag(
  entries: readonly TreeEntry[],
  move: ((board: TreeEntry, project: string) => void) | undefined,
): (event: PointerEvent<HTMLElement>) => void {
  // The ref is only the fallback; the store is read live, so a project deleted mid-drag is seen at once.
  const latest = useRef(entries);
  latest.current = entries;
  const running = useRef<EntryDrag | null>(null);
  return (event) => {
    if (move === undefined || running.current?.dragging === true) return;
    if (pressIsOnInnerControl(event.target)) return;
    const page = event.currentTarget.ownerDocument;
    running.current = pressOnBoard(
      event,
      entryDragHost(() => liveEntries(latest.current), move),
      page,
    );
  };
}
