/**
 * @module
 * How the vault worker tells a board or content worker, on a document's port, how many of its
 * batches are kept where a crash of the vault worker cannot lose them (ADR-0317).
 */

/**
 * How many of a port's batches are kept where a crash of the vault worker cannot lose them.
 */
export interface Keeper {
  /**
   * The next batch taken in on the port, with the promise of its journal record.
   */
  taken(written: Promise<boolean>): void;
  /**
   * The port's first `count` batches are in a chunk.
   */
  saved(count: number): void;
}

/**
 * Tells the board worker, on `port`, how many of its batches are kept (`{ kept: n }`,
 * ADR-0317), so it answers the writers whose edits they hold. A batch is kept once its crash
 * journal record is written or a chunk holds it, and the count moves only over batches that
 * are all kept, so one the journal could not keep (full, or a failing disk) holds back every
 * batch after it until a save holds it.
 */
export function keeper(port: MessagePort): Keeper {
  let handed = 0;
  let kept = 0;
  const written = new Set<number>();
  const advance = (floor: number) => {
    const before = kept;
    kept = Math.max(kept, floor);
    while (written.delete(kept + 1)) kept += 1;
    for (const number of written) if (number <= kept) written.delete(number);
    if (kept > before) port.postMessage({ kept });
  };
  return {
    taken: (record) => {
      const number = (handed += 1);
      void record.then((done) => {
        if (!done) return;
        written.add(number);
        advance(0);
      });
    },
    saved: (count) => advance(count),
  };
}
