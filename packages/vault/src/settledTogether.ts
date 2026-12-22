/**
 * Waits for every one of `writes` to settle, then throws the first failure, in the order given.
 * A create that starts several files at once needs this and not `Promise.all`: that one throws at
 * the first failure while the others are still writing, and the clearing a failed create does
 * would then race with a file that lands after it (ADR-0502).
 */
export async function settledTogether(writes: readonly Promise<unknown>[]): Promise<void> {
  const settled = await Promise.allSettled(writes);
  for (const outcome of settled) if (outcome.status === "rejected") throw outcome.reason;
}
