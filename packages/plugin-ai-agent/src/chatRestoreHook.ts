/**
 * @module
 * Wires the chat's restore (`chatRestore.ts`) to the window: when a board is on screen and the chat
 * is empty, the board's last conversation is read back from the vault (ADR-0670). Kept apart from
 * the layer so the layer only names it.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useAppStore } from "@notorious/app/plugin";
import {
  type ChatBoard,
  chatBoardFor,
  chatBoardsVersion,
  subscribeChatBoards,
} from "./chatBoards.ts";
import { hostCommands } from "./aiAgentPart.ts";
import { restoreChat, type RestoreSource } from "./chatRestore.ts";
import type { ChatStore } from "./chatStore.ts";

/**
 * The way to the core of board `host`, for a restore: its registered commands and its thread reads;
 * null for a host that cannot carry a call (a stand-in with none).
 */
export function hostRestoreSource(host: Pick<ChatBoard, "call">): RestoreSource | null {
  const call = host.call;
  if (call === undefined) return null;
  return {
    commands: () => hostCommands({ call }),
    thread: (thread) => call("thread.read", { thread, before: null, limit: 200 }),
  };
}

/**
 * Begins bringing back the last conversation of `board` into `store`, if the board's host is there
 * to ask the core through (`hostOf`) and the chat is not a stand-in's. Answers the function that
 * takes the board away, after which a late answer fills nothing, or null when nothing was begun.
 * A failure that is not the core's own refusal goes to the page's watchdog.
 */
export function beginRestore(
  store: ChatStore,
  board: string,
  hostOf: (board: string) => Pick<ChatBoard, "call"> | null,
): (() => void) | null {
  if (store.core !== null) return null;
  const host = hostOf(board);
  const source = host === null ? null : hostRestoreSource(host);
  if (source === null) return null;
  let here = true;
  restoreChat(store, board, source, () => here).catch((error: unknown) => reportError(error));
  return () => {
    here = false;
  };
}

/**
 * Brings back the last conversation of the board on screen into `store` once the board's host is
 * there to ask the core through, whenever the chat is empty then. A failure that is not the core's
 * own refusal goes to the page's watchdog.
 */
export function useRestoredChat(store: ChatStore): void {
  const board = useAppStore((state) => state.board?.documentId ?? null);
  const ready = useSyncExternalStore(
    subscribeChatBoards,
    () => chatBoardsVersion(),
    () => 0,
  );
  useEffect(() => {
    if (board === null) return;
    return beginRestore(store, board, chatBoardFor) ?? undefined;
  }, [board, ready, store]);
}
