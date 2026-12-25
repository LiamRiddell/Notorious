/**
 * @module
 * What the vault worker keeps between its messages: the open vault, and for each loaded board the
 * end, the fence and the ports its messages wait on.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { type BoardFence, FENCE_WAIT_MS } from "./boardFence.ts";
import { END_WAIT_MS } from "./boardPort.ts";
import type { VaultService } from "./vaultService.ts";

/**
 * The worker's state: the vault, once started.
 */
export class VaultWorkerState {
  service: VaultService | null = null;
  /**
   * For each loaded board, settles once the board worker has sent its last changes.
   */
  readonly ends = new Map<string, Promise<void>>();
  /**
   * For each loaded board, the fence on its port that a history copy waits on.
   */
  readonly fences = new Map<string, BoardFence>();
  /**
   * For each loaded board, how to retire each port its changes still arrive on (boardPort.ts
   * `load`): a load that retires ends every one of them.
   */
  readonly retirements = new Map<string, Set<() => void>>();
  /**
   * How long unloading a board waits for the board worker's end marker before it saves what
   * has come in and leaves the board loaded until the marker arrives.
   */
  endWaitMs = END_WAIT_MS;
  /**
   * How long a history copy of a loaded board waits for its board worker's fence answer.
   */
  fenceWaitMs = FENCE_WAIT_MS;

  /**
   * The open vault, or a thrown error when none is started.
   */
  vault(): VaultService {
    if (this.service === null) {
      throw new InvalidOperationError({ message: "no vault is open; start one first" });
    }
    return this.service;
  }
}
