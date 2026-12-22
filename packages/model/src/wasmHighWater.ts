/**
 * @module
 * A worker's WebAssembly high water (ADR-0414 §5, #1667): the bytes of every WebAssembly memory
 * instantiated in this thread, which only ever grow, so unloading a document frees nothing the
 * operating system sees and only a fresh worker gives it back. Loro keeps its memory to itself, so
 * this module notes each memory as its instance is made: it must be imported before anything that
 * loads Loro, as the first import of a worker's entry. Imported later, it sees no memory and
 * answers null, so nothing is decided from a number it does not have.
 *
 * It imports nothing, so importing it first loads nothing before it.
 */

/**
 * The memories instantiated in this thread since this module loaded.
 */
const MEMORIES: WebAssembly.Memory[] = [];

/**
 * The constructor this module wraps, kept so it is wrapped once however often it is imported.
 */
const ORIGINAL = WebAssembly.Instance;

/**
 * The constructor that notes each instance's memory, then answers the instance unchanged.
 */
const NOTING = new Proxy(ORIGINAL, {
  construct(target, args, newTarget) {
    const instance: object = Reflect.construct(target, args, newTarget);
    if (instance instanceof ORIGINAL) {
      const memory = instance.exports["memory"];
      if (memory instanceof WebAssembly.Memory) MEMORIES.push(memory);
    }
    return instance;
  },
});

Reflect.set(WebAssembly, "Instance", NOTING);

/**
 * The bytes this thread's WebAssembly memories hold now, which is their high water since memory
 * never shrinks; null when none was seen (this module was imported after Loro loaded).
 */
export function wasmHighWater(): number | null {
  if (MEMORIES.length === 0) return null;
  return MEMORIES.reduce((sum, memory) => sum + memory.buffer.byteLength, 0);
}

/**
 * How many bytes this thread's WebAssembly memory has grown since `before`, a reading of
 * `wasmHighWater()`: null when either reading is missing, since nothing is decided from a number
 * the thread does not have. Memory never shrinks, so a document opened into room an earlier one
 * freed reads as growing less than it holds; whoever counts by it keeps an estimate of its own as
 * the floor (`boardCost`, #1667).
 */
export function wasmGrowthSince(before: number | null): number | null {
  const after = wasmHighWater();
  if (before === null || after === null) return null;
  return Math.max(0, after - before);
}
