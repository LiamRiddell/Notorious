/**
 * @module
 * The board on screen, kept by the core so a restart reopens on it (app-flows.md, "Restoring the
 * last session": each window reopens on its vault, on the board it last showed). The page tells
 * the core each time the board on screen changes, Home included (`app.board.shown`), and when a
 * vault opens with a board remembered, the page opens that board before it tells the core
 * anything, so the start itself never forgets it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   Core-->>Page: app snapshot, vault.board = B
 *   Page->>Page: open B (nothing sent yet)
 *   Page->>Core: app.board.shown C (the person opened C)
 *   Page->>Core: app.board.shown null (Home)
 * ```
 */
import { useEffect, useRef } from "react";
import { APP_SNAPSHOT } from "@notorious/protocol";
import { type Bridge, unlessCoreFailed } from "./bridge.ts";
import { useAppStore } from "./store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "./types.ts";

/**
 * The board to reopen on: the vault's remembered board, when the tree still has it as a board.
 */
export function restoreTarget(app: AppSnapshot | null): TreeEntry | null {
  const board = app?.vault?.board ?? null;
  if (board === null) return null;
  return app?.entries.find((entry) => entry.kind === "board" && entry.documentId === board) ??
    null;
}

/**
 * Reopens the remembered board when a vault opens, then tells the core every board shown after.
 */
export function useShownBoard(
  bridge: Pick<Bridge, "command">,
  app: AppSnapshot | null,
  board: TreeEntry | null,
): void {
  // The vault whose remembered board was looked at, the board being reopened, and the last
  // board the core was told of.
  const restored = useRef<string | null>(null);
  const waiting = useRef<string | null>(null);
  const told = useRef<string | null | undefined>(undefined);
  const vault = app?.vault?.id ?? null;
  const shown = board?.documentId ?? null;
  useEffect(() => {
    if (vault === null || restored.current === vault) return;
    restored.current = vault;
    told.current = undefined;
    const target = restoreTarget(app);
    if (target === null || board !== null) return;
    waiting.current = target.documentId;
    useAppStore.getState().openBoard(target);
  }, [vault]);
  useEffect(() => {
    if (vault === null || restored.current !== vault) return;
    // Until the remembered board is on screen there is nothing new to tell.
    if (waiting.current !== null) {
      if (shown !== waiting.current) return;
      waiting.current = null;
      told.current = shown;
      return;
    }
    if (told.current === shown) return;
    told.current = shown;
    void bridge.command("app.board.shown", { board: shown }, APP_SNAPSHOT).catch((error) =>
      unlessCoreFailed(error, undefined)
    );
  }, [vault, shown]);
}
