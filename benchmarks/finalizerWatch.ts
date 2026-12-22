/**
 * @module
 * Watches the runtime's finalizers for the freeing benchmark (#1533): imported before anything
 * that makes a CRDT document, it stands in for `FinalizationRegistry`, so every finalizer the
 * CRDT's bindings register is counted, and the time each batch of them takes in one task is
 * read. A batch is the finalizers run with less than a millisecond between one and the next,
 * which the runtime runs together in one task.
 */

/**
 * What the finalizers did since the watch was last reset.
 */
export interface FinalizerReadings {
  readonly registered: number;
  readonly unregistered: number;
  readonly run: number;
  readonly longestBatchMs: number;
}

const counts = { registered: 0, unregistered: 0, run: 0, longestBatchMs: 0 };
let batchStart = -1;
let batchEnd = -1;

/**
 * Counts one finalizer run, in its batch.
 */
function ran(started: number, ended: number): void {
  counts.run += 1;
  if (batchEnd < 0 || started - batchEnd > 1) batchStart = started;
  batchEnd = ended;
  counts.longestBatchMs = Math.max(counts.longestBatchMs, batchEnd - batchStart);
}

const Original = globalThis.FinalizationRegistry;

/**
 * The runtime's registry, counting.
 */
class CountingRegistry<Held> extends Original<Held> {
  constructor(callback: (held: Held) => void) {
    super((held: Held) => {
      const started = performance.now();
      callback(held);
      ran(started, performance.now());
    });
  }

  override register(target: WeakKey, held: Held, token?: WeakKey): void {
    counts.registered += 1;
    super.register(target, held, token);
  }

  override unregister(token: WeakKey): boolean {
    counts.unregistered += 1;
    return super.unregister(token);
  }
}

Reflect.set(globalThis, "FinalizationRegistry", CountingRegistry);

/**
 * What the finalizers did since the last reset, and starts counting afresh.
 */
export function finalizerReadings(): FinalizerReadings {
  const readings = { ...counts };
  counts.registered = 0;
  counts.unregistered = 0;
  counts.run = 0;
  counts.longestBatchMs = 0;
  batchStart = -1;
  batchEnd = -1;
  return readings;
}
