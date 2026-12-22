/**
 * @module
 * The menu a right-click on a comment pin opens (#1834), at the pointer, as a keyboard's Shift+F10
 * or Menu key on the focused pin opens it at the pin: Open thread (Close thread while its card is
 * open), Resolve or Reopen, Mark unread or Mark read, Copy link to thread, and Delete thread, which
 * only the thread's own writer is offered. Every row does what the card's own button does, so the
 * menu is a second way to the same commands and adds none: Copy link runs `app.comment.copy_link`,
 * Delete thread opens the card on its confirmation, since a thread goes with its replies.
 */
import { type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import type { CommentAuthor, CommentThread } from "@notorious/protocol";
import { Nui, type NuiMenuItem } from "@notorious/ui/kit";
import type { BoardComments } from "./boardComments.ts";
import type { PinTone } from "./commentModel.ts";
import { translate } from "./commentsWords.ts";

/**
 * What a pin's menu offers depends on: whether the thread's card is open, how the pin reads for the
 * person, and whether the person wrote the thread's first message.
 */
export interface PinMenuFacts {
  readonly open: boolean;
  readonly tone: PinTone;
  readonly mine: boolean;
}

/**
 * The value of each row, which `onSelect` hands back.
 */
export const PIN_MENU_ROWS = Object.freeze({
  open: "pin.open",
  resolve: "pin.resolve",
  unread: "pin.unread",
  link: "pin.link",
  remove: "pin.remove",
});

/**
 * Whether `me` wrote the first message of `thread`: the writer of a thread may delete it.
 */
export function ownsThread(thread: CommentThread, me: CommentAuthor | null): boolean {
  const first = thread.messages[0];
  return me !== null && first !== undefined && first.author.kind === me.kind &&
    first.author.name === me.name;
}

/**
 * The rows of a pin's menu for `facts`, in the order the card's own buttons run. Delete thread is
 * left out for a thread the person did not start.
 */
export function pinMenuItems(facts: PinMenuFacts): NuiMenuItem[] {
  const resolved = facts.tone === "resolved";
  const items: NuiMenuItem[] = [
    {
      type: "item",
      label: translate(facts.open ? "cmt.closeThread" : "cmt.openThread"),
      icon: facts.open ? "x" : "message-square",
      value: PIN_MENU_ROWS.open,
    },
    {
      type: "item",
      label: translate(resolved ? "thr.reopen" : "thr.resolve"),
      icon: resolved ? "rotate-ccw" : "check",
      value: PIN_MENU_ROWS.resolve,
    },
    {
      type: "item",
      label: translate(facts.tone === "unread" ? "cmt.markRead" : "u.markUnread"),
      icon: facts.tone === "unread" ? "eye" : "circle-dot",
      value: PIN_MENU_ROWS.unread,
    },
    {
      type: "item",
      label: translate("cmt.copyLink"),
      icon: "link",
      value: PIN_MENU_ROWS.link,
    },
  ];
  if (facts.mine) {
    items.push(
      { type: "separator" },
      {
        type: "item",
        label: translate("thr.delThr"),
        icon: "trash",
        danger: true,
        value: PIN_MENU_ROWS.remove,
      },
    );
  }
  return items;
}

/**
 * Does what the chosen row says to thread `id`, which is a no-op for a value that is no row.
 */
export function choosePinRow(
  comments: BoardComments,
  id: string,
  value: string,
  facts: PinMenuFacts,
): void {
  if (value === PIN_MENU_ROWS.open) {
    comments.show(facts.open ? null : id);
  } else if (value === PIN_MENU_ROWS.resolve) {
    // Resolving closes the card, as the card's own button does.
    const resolving = facts.tone !== "resolved";
    if (resolving) comments.show(null);
    void comments.resolve(id, resolving);
  } else if (value === PIN_MENU_ROWS.unread) {
    if (facts.tone === "unread") void comments.markRead(id);
    else {
      comments.show(null);
      void comments.markUnread(id);
    }
  } else if (value === PIN_MENU_ROWS.link) {
    comments.copyLink(id);
  } else if (value === PIN_MENU_ROWS.remove && facts.mine) {
    // The card opens with its question, because deleting a thread takes its replies with it.
    comments.askDelete(id);
    comments.show(id);
  }
}

/**
 * A pin's menu, opened at `at` in viewport pixels. It is drawn in the page's body, because a pin
 * sits in a moved element, which a fixed menu would be placed against. It closes itself when the
 * thread is gone.
 */
export function PinMenu(
  props: {
    readonly id: string;
    readonly comments: BoardComments;
    readonly thread: CommentThread | undefined;
    readonly open: boolean;
    readonly at: { readonly x: number; readonly y: number };
    readonly onClose: () => void;
  },
): ReactNode {
  const { id, comments, thread, onClose } = props;
  const gone = thread === undefined;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (thread === undefined) return null;
  const facts: PinMenuFacts = {
    open: props.open,
    tone: comments.tone(id),
    mine: ownsThread(thread, comments.me()),
  };
  return createPortal(
    <Nui.Menu
      label={translate("cmt.menu")}
      items={pinMenuItems(facts)}
      at={{ x: props.at.x, y: props.at.y }}
      onSelect={(value) => choosePinRow(comments, id, value, facts)}
      onClose={() => onClose()}
    />,
    document.body,
  );
}

/**
 * The point a menu opens at for a context menu event: where the pointer is, or the middle of the
 * pin for a key, whose event carries no place.
 */
export function menuPoint(
  event: { readonly clientX: number; readonly clientY: number },
  pin: { getBoundingClientRect(): { left: number; top: number; width: number; height: number } },
): { x: number; y: number } {
  const placed = Number.isFinite(event.clientX) && Number.isFinite(event.clientY) &&
    !(event.clientX === 0 && event.clientY === 0);
  if (placed) return { x: event.clientX, y: event.clientY };
  const box = pin.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}
