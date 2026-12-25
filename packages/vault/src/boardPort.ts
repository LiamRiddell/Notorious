/**
 * @module
 * A board's port between the board worker and the vault worker (docs/architecture/core.md): loading
 * a board connects the port its changes arrive on, counts which batches a chunk or the crash
 * journal keeps, and unloading lets the board go once its last changes are in. The other way, the
 * port tells the board worker how many of its batches are saved and kept (`{ saved: n }`,
 * `{ kept: n }`), asks for a fence (boardFence.ts), and hands over what the vault worker took in and
 * the board worker lacks: `{ lacked: update }` (`VaultService.onTakenIn`, #4342), to which the board
 * worker answers whether it still lacks any of it (`{ lacking: true }`, `{ lacking: false }`).
 */
import { ArgumentError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ownField } from "@notorious/validation";
import { BOARD_END } from "@notorious/protocol";
import { BoardFence } from "./boardFence.ts";
import { keeper } from "./portKeeper.ts";
import { FILE_SYSTEM_ERRORS } from "./fileFailures.ts";
import type { VaultWorkerState } from "./vaultWorkerState.ts";
import type { VaultService } from "./vaultService.ts";

/**
 * Loads a board and connects the port its changes will arrive on.
 */
export async function load(
  state: VaultWorkerState,
  board: string,
  ports: readonly MessagePort[],
): Promise<unknown> {
  const port = ports[0];
  if (port === undefined || ports.length !== 1) {
    throw new ArgumentError({
      message: "loading a board needs one port",
      context: { argument: "ports", ports: ports.length },
    });
  }
  const loaded = await state.vault().loadBoard(board, () => listen(state, board, port));
  return { board, state: loaded };
}

/**
 * Ends every port a board's changes arrive on, because the board worker that sent on them failed
 * (#3900). Batches it posted that are still on their way are dropped with the port, so what the
 * vault keeps is what it held at this moment, and any load asked for afterwards reads that same
 * state: the reloaded view and the vault agree however late the failed worker's last batches
 * arrive. A batch is acknowledged to its writer only once it is kept (ADR-0317), so a dropped one
 * was never acknowledged. A board with no port open is left as it is.
 */
export function retire(state: VaultWorkerState, board: string): null {
  for (const finish of [...(state.retirements.get(board) ?? [])]) finish();
  return null;
}

/**
 * Records how to end a board's port, so a retirement ends it; answers how to forget it.
 */
function registerRetirement(
  state: VaultWorkerState,
  board: string,
  finish: () => void,
): () => void {
  const open = state.retirements.get(board) ?? new Set<() => void>();
  open.add(finish);
  state.retirements.set(board, open);
  return () => {
    open.delete(finish);
    if (open.size === 0 && state.retirements.get(board) === open) state.retirements.delete(board);
  };
}

/**
 * The fence of a board's port, which a history copy waits on for the batches still on their way. A
 * board loaded again lets go of the old port's fences, whose batches no longer count.
 */
function fenceOn(state: VaultWorkerState, board: string, port: MessagePort): BoardFence {
  const fence = new BoardFence((message) => port.postMessage(message), state.fenceWaitMs);
  state.fences.get(board)?.release();
  state.fences.set(board, fence);
  return fence;
}

/**
 * Hands the board worker on `port` what the vault takes in of `board` that its copy lacks, and notes
 * that it lacks it until it answers. Answers a function that stops both as the port ends.
 */
function handOver(vault: VaultService, board: string, port: MessagePort): () => void {
  const stop = vault.onTakenIn((taken, update) => {
    if (taken !== board) return;
    port.postMessage({ lacked: update });
    vault.boardLacks(port, true);
  });
  return () => {
    stop();
    vault.boardLacks(port, false);
  };
}

/**
 * Takes in the batches that arrive on a board's port, confirms them, and ends with the board
 * worker's end marker, or when the port is retired.
 */
function listen(state: VaultWorkerState, board: string, port: MessagePort): void {
  const vault = state.vault();
  // Each message on the port is one batch of the board's changes, as Loro update bytes,
  // until the end marker says the board worker has closed the board.
  let ended = () => {};
  const end = new Promise<void>((resolve) => (ended = resolve));
  state.ends.set(board, end);
  // Each save tells the board worker how many of this port's batches a chunk now holds, so it
  // can let them go; until then it keeps them, in case this worker fails. They are counted per
  // port, so a port still finishing after its board was loaded again never confirms the
  // other's batches: for each batch not yet confirmed, the board's count once it was taken in.
  const waiting: number[] = [];
  let confirmed = 0;
  const keep = keeper(port);
  const stop = vault.onSaved((saved, through) => {
    if (saved !== board) return;
    const before = confirmed;
    while (waiting.length > 0 && (waiting[0] ?? through + 1) <= through) {
      waiting.shift();
      confirmed += 1;
    }
    if (confirmed > before) port.postMessage({ saved: confirmed });
    keep.saved(confirmed);
  });
  const stopHanding = handOver(vault, board, port);
  const fence = fenceOn(state, board, port);
  // Ends the port: its listener, fence and end promise, and the port itself, which drops any
  // message still queued on it.
  const finish = () => {
    stop();
    stopHanding();
    ended();
    fence.release();
    if (state.fences.get(board) === fence) state.fences.delete(board);
    forget();
    port.close();
  };
  const forget = registerRetirement(state, board, finish);
  // A batch the vault could not take in is never confirmed, and nor is any after it, so the
  // board worker keeps them.
  let taking = true;
  port.onmessage = (event: MessageEvent) => {
    if (event.data instanceof Uint8Array) {
      const taken = vault.append(board, event.data);
      if (taken && taking) {
        waiting.push(vault.receivedCount(board));
        keep.taken(vault.whenKept(board));
      } else {
        taking = false;
      }
    } else if (event.data === BOARD_END) {
      finish();
    } else {
      const lacking = ownField(event.data, "lacking");
      if (typeof lacking === "boolean") vault.boardLacks(port, lacking);
      else fence.heard(event.data);
    }
  };
}

/**
 * How long unloading a board waits for the board worker's end marker.
 */
export const END_WAIT_MS = 5_000;

/**
 * True when `promise` settles within `ms`.
 */
async function settlesWithin(promise: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), ms)));
  const settled = await Promise.race([promise.then(() => true), late]);
  clearTimeout(timer);
  return settled;
}

/**
 * Lets a board go once its last changes are in: waits for the end marker, then saves. A board
 * worker slower than `endWaitMs` (a slow machine, a huge board) still has batches on their
 * way: what has come in is saved at once, and the board stays loaded, taking in and saving
 * the late batches, until the marker arrives and it is let go (#478).
 */
export async function unload(state: VaultWorkerState, board: string): Promise<null> {
  const vault = state.vault();
  const end = state.ends.get(board);
  if (end !== undefined && !(await settlesWithin(end, state.endWaitMs))) {
    await vault.flush(board);
    void end.then(async () => {
      // Loaded again meanwhile, or the vault closed: the board is no longer this unload's.
      if (state.ends.get(board) !== end || state.service !== vault) return;
      state.ends.delete(board);
      // A disk that refuses the last save leaves the board's journal; anything else is logged.
      await vault.unload(board).catch((error) =>
        loggedFallback(error, undefined, "vault-worker", ...FILE_SYSTEM_ERRORS)
      );
    });
    return null;
  }
  state.ends.delete(board);
  await vault.unload(board);
  return null;
}
