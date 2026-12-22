/**
 * @module
 * The reason the board on screen cannot be written, read from the app and board stores and told to
 * its controller as it changes (#237).
 */
import { useEffect } from "react";
import type { BoardController } from "./boardController.ts";
import { type ReadOnlyReason, readOnlyReason, readOnlyWords } from "./boardAccess.ts";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * Why the board on screen can't be written, or null (#237), told to its controller as it
 * changes: the core stopped answering, the board is newer than this Notorious, or the vault
 * can't be reached or written.
 */
export function useReadOnly(
  controller: BoardController | null,
  board: string,
): ReadOnlyReason | null {
  const health = useAppStore((state) => state.app?.health);
  const coreConnected = useAppStore((state) => state.coreConnected);
  const vault = useAppStore((state) => state.app?.vault?.name ?? "the vault");
  const newerFormat = useBoardStore((state) => state.newerFormat);
  const viewingPast = useBoardStore((state) => state.pastIndex !== null);
  const reason = readOnlyReason({ health, coreConnected, newerFormat, viewingPast, board });
  const refusal = reason === null ? "" : readOnlyWords(reason, vault).refusal;
  useEffect(() => controller?.setReadOnly(reason, refusal), [controller, reason, refusal]);
  return reason;
}
